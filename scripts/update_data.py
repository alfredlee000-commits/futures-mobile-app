#!/usr/bin/env python3
"""
期货投研知识库 PWA —— 每日盘后数据自动更新脚本

运行环境: GitHub Actions (或任意 Linux 定时任务)
数据源: AKShare（公开期货日线结算/收盘数据）
策略:
  1. 先读取现有 public/data/latest.json 作为基准，绝不因单个接口波动而清空旧数据。
  2. 拉取 8 个品种（JM / J / I / RB / HC / FG / SA / V）主力连续合约日线（最近 60 个交易日）。
  3. 计算 01 / 05 / 09 活跃合约比值（尤其是煤焦比 J/JM 与 20 日滚动中位数）。
  4. 自动计算高炉螺纹盘面利润: RB - (0.5 * J + 1.6 * I) / 0.9 - 900。
  5. 安全写回 public/data/latest.json（仅在至少成功更新部分品种或强制模式下更新 generatedAt）。

用法:
  python3 scripts/update_data.py
  python3 scripts/update_data.py --dry-run
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
DATA_PATH = ROOT / "public" / "data" / "latest.json"

MAIN_SYMBOLS = {
    "JM": "JM0",
    "J": "J0",
    "I": "I0",
    "RB": "RB0",
    "HC": "HC0",
    "FG": "FG0",
    "SA": "SA0",
    "V": "V0",
}

RATIO_PAIRS = [
    ("J/JM", "J", "JM"),
    ("RB/JM", "RB", "JM"),
    ("RB/J", "RB", "J"),
    ("RB/I", "RB", "I"),
    ("J/I", "J", "I"),
]


def cst_now() -> dt.datetime:
    return dt.datetime.now(dt.timezone(dt.timedelta(hours=8)))


def upcoming_159_months(ref: dt.date) -> tuple[str, str, dict[str, str]]:
    """返回当前最近的 01/05/09 主力交接合约年月后缀（如 '2701', '2705', '2709'）。"""
    candidates: list[tuple[dt.date, str]] = []
    for y in (ref.year, ref.year + 1, ref.year + 2):
        for m in (1, 5, 9):
            d = dt.date(y, m, 1)
            if d > ref + dt.timedelta(days=15):
                candidates.append((d, f"{y % 100:02d}{m:02d}"))
    front = candidates[0][1]
    next_c = candidates[1][1]
    by_month: dict[str, str] = {}
    for _, ym in candidates:
        mm = ym[2:]
        if mm not in by_month:
            by_month[mm] = ym
    return front, next_c, by_month


def quantile(sorted_vals: list[float], q: float) -> float:
    if not sorted_vals:
        return 0.0
    pos = (len(sorted_vals) - 1) * q
    lo = int(pos)
    hi = min(lo + 1, len(sorted_vals) - 1)
    frac = pos - lo
    return sorted_vals[lo] * (1 - frac) + sorted_vals[hi] * frac


def pick_price_series(df: Any) -> tuple[list[tuple[str, float]], dict[str, Any]]:
    """从 AKShare 返回的 DataFrame 中提取 (date_str, settle_or_close) 列表。"""
    import pandas as pd

    col_date = "日期" if "日期" in df.columns else df.columns[0]
    col_settle = "动态结算价" if "动态结算价" in df.columns else ("结算价" if "结算价" in df.columns else None)
    col_close = "收盘价" if "收盘价" in df.columns else "close"
    col_vol = "成交量" if "成交量" in df.columns else None
    col_oi = "持仓量" if "持仓量" in df.columns else None

    df = df.copy()
    df[col_date] = pd.to_datetime(df[col_date]).dt.strftime("%Y-%m-%d")
    df = df.sort_values(col_date)

    series: list[tuple[str, float]] = []
    for _, row in df.tail(250).iterrows():
        val = None
        if col_settle and pd.notna(row[col_settle]) and float(row[col_settle]) > 0:
            val = float(row[col_settle])
        elif col_close in df.columns and pd.notna(row[col_close]) and float(row[col_close]) > 0:
            val = float(row[col_close])
        if val is not None:
            series.append((str(row[col_date]), round(val, 4)))

    last_row = df.iloc[-1]
    meta = {
        "volume": int(float(last_row[col_vol])) if col_vol and pd.notna(last_row[col_vol]) else None,
        "openInterest": int(float(last_row[col_oi])) if col_oi and pd.notna(last_row[col_oi]) else None,
    }
    return series, meta


def fetch_specific_contract(ak: Any, code: str, ym: str) -> list[tuple[str, float]]:
    """尝试拉取指定 01/05/09 合约（自动兼容郑商所 3 位年月格式如 FG705）。"""
    symbols = [f"{code}{ym}"]
    if code in {"FG", "SA"} and len(ym) == 4:
        symbols.append(f"{code}{ym[1:]}")
    for sym in symbols:
        try:
            df = ak.futures_zh_daily_sina(symbol=sym)
            if df is not None and len(df) > 0:
                series, _ = pick_price_series(df)
                if series:
                    return series
        except Exception:
            continue
    return []


def align_ratio_series(s1: list[tuple[str, float]], s2: list[tuple[str, float]]) -> list[tuple[str, float]]:
    m1 = dict(s1)
    m2 = dict(s2)
    dates = sorted(set(m1.keys()) & set(m2.keys()))
    out: list[tuple[str, float]] = []
    for d in dates:
        if m2[d] > 0:
            out.append((d, round(m1[d] / m2[d], 5)))
    return out


def update_dataset(data: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    logs: list[str] = []
    try:
        import akshare as ak
    except ImportError as exc:
        logs.append(f"未安装 akshare，跳过在线拉取: {exc}")
        return data, logs

    now = cst_now()
    front_ym, next_ym, month_map = upcoming_159_months(now.date())
    logs.append(f"目标交接合约: front={front_ym}, next={next_ym}, map={month_map}")

    main_series_map: dict[str, list[tuple[str, float]]] = {}
    ok_count = 0
    latest_date = data.get("meta", {}).get("cutoffs", {}).get("market")

    # 1. 拉取 8 品种主力连续合约
    for item in data.get("contracts", []):
        code = item["code"]
        sym = MAIN_SYMBOLS[code]
        try:
            df = ak.futures_main_sina(symbol=sym)
            if df is None or len(df) == 0:
                logs.append(f"[WARN] {code}({sym}) 返回空数据，保留旧值")
                continue
            series, meta = pick_price_series(df)
            if not series:
                logs.append(f"[WARN] {code}({sym}) 无有效价格，保留旧值")
                continue
            main_series_map[code] = series
            last_d, last_p = series[-1]
            prev_p = series[-2][1] if len(series) >= 2 else None
            chg = round((last_p - prev_p) / prev_p * 100, 2) if prev_p and prev_p > 0 else None

            item["contract"] = sym
            item["price"] = round(last_p, 2)
            item["prevPrice"] = round(prev_p, 2) if prev_p is not None else None
            item["changePct"] = chg
            item["volume"] = meta["volume"]
            item["openInterest"] = meta["openInterest"]
            item["updatedAt"] = last_d
            item["history"] = [{"d": d, "p": round(p, 2)} for d, p in series[-60:]]
            ok_count += 1
            if not latest_date or last_d > latest_date:
                latest_date = last_d
            logs.append(f"[OK] {code}({sym}) {last_d} = {last_p:.2f} ({chg if chg is not None else '—'}%)")
        except Exception as exc:
            logs.append(f"[ERR] {code}({sym}) 拉取失败，保留旧值: {exc}")

    # 2. 更新 5 组黑色比值（基于主力连续最新 60 日序列）
    if len(main_series_map) >= 2:
        for r in data.get("ratios", []):
            key = r["key"]
            match = next((x for x in RATIO_PAIRS if x[0] == key), None)
            if not match:
                continue
            _, c1, c2 = match
            if c1 not in main_series_map or c2 not in main_series_map:
                continue
            rs = align_ratio_series(main_series_map[c1], main_series_map[c2])
            if not rs:
                continue
            r["mainLatest"] = rs[-1][1]
            r["mainUpdatedAt"] = rs[-1][0]
            r["history"] = [{"d": d, "v": v} for d, v in rs[-60:]]
            # 更新各月份对应合约最新值（若具体合约可拉取）
            for mm, field in (("01", "m01"), ("05", "m05"), ("09", "m09")):
                s1 = fetch_specific_contract(ak, c1, month_map[mm])
                s2 = fetch_specific_contract(ak, c2, month_map[mm])
                spec = align_ratio_series(s1, s2)
                if spec:
                    r.setdefault(field, {})["latest"] = spec[-1][1]
                    r[field]["contractYm"] = month_map[mm]
                    r[field]["updatedAt"] = spec[-1][0]
        logs.append("[OK] 五组比值序列更新完成")

    # 3. 更新煤焦比 159 循环（front / next）
    try:
        j_next = fetch_specific_contract(ak, "J", next_ym)
        jm_next = fetch_specific_contract(ak, "JM", next_ym)
        r_next = align_ratio_series(j_next, jm_next)
        if r_next:
            vals20 = sorted(v for _, v in r_next[-20:])
            c159 = data.setdefault("cycle159", {})
            c159["currentContract"] = next_ym
            c159["currentDate"] = r_next[-1][0]
            c159["currentRatio"] = round(r_next[-1][1], 4)
            c159["median20d"] = round(quantile(vals20, 0.5), 4)
            c159["history"] = [{"d": d, "v": round(v, 4)} for d, v in r_next[-60:]]
            data["meta"]["sources"]["cycle159"] = {
                "status": "live",
                "updatedAt": r_next[-1][0],
                "note": f"自动更新 {next_ym} 合约",
            }
            logs.append(f"[OK] 159 循环 {next_ym} = {c159['currentRatio']} (20日中位 {c159['median20d']})")

        j_front = fetch_specific_contract(ak, "J", front_ym)
        jm_front = fetch_specific_contract(ak, "JM", front_ym)
        r_front = align_ratio_series(j_front, jm_front)
        if r_front:
            data["cycle159"]["frontContract"] = front_ym
            data["cycle159"]["frontRatio"] = round(r_front[-1][1], 4)
    except Exception as exc:
        logs.append(f"[ERR] 159 循环更新失败，保留旧值: {exc}")

    # 4. 更新高炉螺纹盘面利润（基于主力连续对齐序列）
    if all(k in main_series_map for k in ("RB", "J", "I")):
        m_rb = dict(main_series_map["RB"])
        m_j = dict(main_series_map["J"])
        m_i = dict(main_series_map["I"])
        dates = sorted(set(m_rb) & set(m_j) & set(m_i))
        if dates:
            hist = []
            for d in dates[-60:]:
                p = m_rb[d] - (0.5 * m_j[d] + 1.6 * m_i[d]) / 0.9 - 900.0
                hist.append({"d": d, "v": round(p, 2)})
            data["rebarProfit"]["latest"] = hist[-1]["v"]
            data["rebarProfit"]["updatedAt"] = hist[-1]["d"]
            data["rebarProfit"]["history"] = hist
            logs.append(f"[OK] 螺纹盘面利润 {hist[-1]['d']} = {hist[-1]['v']} 元/吨")

    # 4.5 同步第三代模型旁路观察的最新合约价格（不覆盖冻结的研究快照）
    if "research" in data and "snapshot2705" in data["research"]:
        snap = data["research"]["snapshot2705"]
        live_px = {}
        for code in ("J", "JM", "RB", "I"):
            if code in main_series_map and main_series_map[code]:
                live_px[code] = round(main_series_map[code][-1][1], 2)
        if len(live_px) == 4:
            snap["live"] = {
                "updatedAt": latest_date,
                "prices": live_px,
                "ratios": {
                    "J/JM": round(live_px["J"] / live_px["JM"], 4) if live_px["JM"] > 0 else None,
                    "RB/JM": round(live_px["RB"] / live_px["JM"], 4) if live_px["JM"] > 0 else None,
                    "RB/J": round(live_px["RB"] / live_px["J"], 4) if live_px["J"] > 0 else None,
                    "RB/I": round(live_px["RB"] / live_px["I"], 4) if live_px["I"] > 0 else None,
                    "J/I": round(live_px["J"] / live_px["I"], 4) if live_px["I"] > 0 else None,
                },
            }

    # 5. 更新元数据时间戳
    meta = data.setdefault("meta", {})
    meta["generatedAt"] = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    if ok_count > 0:
        meta["dataMode"] = "live"
        meta["dataModeLabel"] = f"已自动更新（{ok_count}/8 品种 · 北京时间 {now.strftime('%Y-%m-%d %H:%M')}）"
        meta["cutoffs"]["market"] = latest_date
        meta["cutoffs"]["ratios"] = latest_date
        meta["sources"]["futures_main"] = {
            "status": "live",
            "updatedAt": latest_date,
            "note": f"AKShare 更新成功 {ok_count}/8",
        }
    else:
        meta["sources"]["futures_main"] = {
            "status": "stale",
            "updatedAt": meta.get("cutoffs", {}).get("market"),
            "note": "本次未拉取到新数据，已保留上次有效缓存",
        }
    return data, logs


def validate_schema(data: dict[str, Any]) -> None:
    required_top = ("meta", "contracts", "ratios", "cycle159", "weekly", "rebarProfit", "estate")
    for k in required_top:
        if k not in data:
            raise ValueError(f"缺少顶层字段: {k}")
    if len(data["contracts"]) != 8:
        raise ValueError(f"预期 8 个品种，实际 {len(data['contracts'])}")
    if len(data["ratios"]) != 5:
        raise ValueError(f"预期 5 组比值，实际 {len(data['ratios'])}")


def main() -> int:
    parser = argparse.ArgumentParser(description="更新期货投研知识库 PWA 静态数据 JSON")
    parser.add_argument("--dry-run", action="store_true", help="仅验证不写入文件")
    parser.add_argument("--validate-only", action="store_true", help="仅校验现有 latest.json 结构")
    args = parser.parse_args()

    if not DATA_PATH.exists():
        print(f"找不到基准文件: {DATA_PATH}", file=sys.stderr)
        return 1

    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    validate_schema(data)

    if args.validate_only:
        print(f"[OK] 结构校验通过: {DATA_PATH}")
        return 0

    updated, logs = update_dataset(data)
    validate_schema(updated)
    for line in logs:
        print(line)

    if args.dry_run:
        print("[DRY-RUN] 未写入文件")
        return 0

    DATA_PATH.write_text(json.dumps(updated, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[OK] 已写入 {DATA_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
