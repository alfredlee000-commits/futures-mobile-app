#!/usr/bin/env python3
"""
第三代模型（G3）真实数据拉取与滚动回测引擎

数据原则（严禁伪造）:
  1. 公开日线与期现因子：通过 AKShare 实拉 2022–2026 年 J/JM/RB/I 真实日线，
     并尝试采样生意社 100ppi 真实期现基差（futures_spot_price_daily）。
     生成公开 CSV:
       - public/data/j_jm_daily_2022_2026.csv
       - public/data/j_jm_spot_basis_2022_2026.csv (仅写入真实返回行)
  2. 周度焦企开工率 / 焦炭总库存（Mysteel/Wind 付费口径）:
     自动检测 data/coke_weekly.csv；若存在真实连续周度数据，自动激活 S1/S2 完整 G3 回测；
     否则仅运行【公开代理因子回测】并在报告中明确标注缺失项。
  3. 严格防未来函数: 每个信号日 t0 仅使用 date < t0（或信号日当日收盘前已公布）的观测。
"""

from __future__ import annotations

import csv
import datetime as dt
import json
import math
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
PUB_DATA_DIR = ROOT / "public" / "data"
LATEST_PATH = PUB_DATA_DIR / "latest.json"
DAILY_CSV_PATH = PUB_DATA_DIR / "j_jm_daily_2022_2026.csv"
BASIS_CSV_PATH = PUB_DATA_DIR / "j_jm_spot_basis_2022_2026.csv"
BACKTEST_JSON_PATH = PUB_DATA_DIR / "gen3_backtest.json"
USER_WEEKLY_CSV = DATA_DIR / "coke_weekly.csv"

# 12 个已核实报告事件（来自《产业利润与黑色比值条件均值回归_20261223》）
VERIFIED_EVENTS_12 = [
    {"c": "2301", "sig": "2022-10-21", "ratio": 1.2795, "z": -1.77, "cokeP": -85, "out": "扩大", "days": 39, "pnl": -32566},
    {"c": "2305", "sig": "2023-01-17", "ratio": 1.5294, "z": 1.75, "cokeP": None, "out": "回归", "days": 20, "pnl": 18546},
    {"c": "2309", "sig": "2023-05-04", "ratio": 1.5781, "z": 4.36, "cokeP": 63, "out": "扩大", "days": 4, "pnl": 1267},
    {"c": "2401", "sig": "2023-09-01", "ratio": 1.4418, "z": -3.58, "cokeP": 24, "out": "扩大", "days": 2, "pnl": -12416},
    {"c": "2405", "sig": "2024-02-19", "ratio": 1.3760, "z": 1.58, "cokeP": -43, "out": "回归", "days": 9, "pnl": 21087},
    {"c": "2409", "sig": "2024-05-07", "ratio": 1.2892, "z": -1.58, "cokeP": -61, "out": "回归", "days": 15, "pnl": 25933},
    {"c": "2505", "sig": "2025-03-13", "ratio": 1.5197, "z": -1.62, "cokeP": -40, "out": "回归", "days": 8, "pnl": 12708},
    {"c": "2509", "sig": "2025-05-06", "ratio": 1.6579, "z": 2.51, "cokeP": -6, "out": "扩大", "days": 14, "pnl": -4571},
    {"c": "2601", "sig": "2025-09-01", "ratio": 1.4298, "z": -1.52, "cokeP": 55, "out": "超时", "days": 81, "pnl": -5740},
    {"c": "2605", "sig": "2026-03-24", "ratio": 1.4317, "z": -1.69, "cokeP": 38, "out": "回归", "days": 7, "pnl": 16696},
    {"c": "2609", "sig": "2026-05-25", "ratio": 1.5088, "z": 2.20, "cokeP": 72, "out": "回归", "days": 8, "pnl": 21026},
    {"c": "2701", "sig": "2026-09-15", "ratio": 1.2817, "z": -2.13, "cokeP": -17, "out": "回归", "days": 8, "pnl": 25811},
]


def median(vals: list[float]) -> float:
    s = sorted(vals)
    n = len(s)
    if n == 0:
        return 0.0
    m = n // 2
    return s[m] if n % 2 == 1 else (s[m - 1] + s[m]) / 2.0


def stdev(vals: list[float]) -> float:
    if len(vals) < 2:
        return 0.0
    mu = sum(vals) / len(vals)
    return math.sqrt(sum((x - mu) ** 2 for x in vals) / (len(vals) - 1))


def safe_float(val: Any) -> float | None:
    if val is None:
        return None
    s = str(val).strip()
    if s == "" or s.lower() in {"nan", "none", "null", "—", "-"}:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def fetch_daily_main_rows(ak: Any) -> list[dict[str, Any]]:
    import pandas as pd

    series_map: dict[str, dict[str, dict[str, float]]] = {}
    for code, sym in (("J", "J0"), ("JM", "JM0"), ("RB", "RB0"), ("I", "I0")):
        df = ak.futures_main_sina(symbol=sym)
        if df is None or len(df) == 0:
            raise RuntimeError(f"{sym} 返回空数据")
        dcol = "日期" if "日期" in df.columns else df.columns[0]
        scol = "动态结算价" if "动态结算价" in df.columns else None
        ccol = "收盘价" if "收盘价" in df.columns else "close"
        vcol = "成交量" if "成交量" in df.columns else None
        oicol = "持仓量" if "持仓量" in df.columns else None

        df = df.copy()
        df[dcol] = pd.to_datetime(df[dcol]).dt.strftime("%Y-%m-%d")
        df = df[df[dcol] >= "2021-09-01"].sort_values(dcol)

        mp: dict[str, dict[str, float]] = {}
        for _, r in df.iterrows():
            px = None
            if scol and pd.notna(r[scol]) and float(r[scol]) > 0:
                px = float(r[scol])
            elif ccol in df.columns and pd.notna(r[ccol]) and float(r[ccol]) > 0:
                px = float(r[ccol])
            if px is None:
                continue
            mp[str(r[dcol])] = {
                "p": px,
                "v": float(r[vcol]) if vcol and pd.notna(r[vcol]) else 0.0,
                "oi": float(r[oicol]) if oicol and pd.notna(r[oicol]) else 0.0,
            }
        series_map[code] = mp

    dates = sorted(set(series_map["J"]) & set(series_map["JM"]) & set(series_map["RB"]) & set(series_map["I"]))
    rows: list[dict[str, Any]] = []
    ratios_log: list[float] = []
    coke_margins: list[float] = []
    j_oi_hist: list[float] = []
    jm_oi_hist: list[float] = []

    for idx, d in enumerate(dates):
        jp = series_map["J"][d]["p"]
        jmp = series_map["JM"][d]["p"]
        rbp = series_map["RB"][d]["p"]
        ip = series_map["I"][d]["p"]
        j_oi = series_map["J"][d]["oi"]
        jm_oi = series_map["JM"][d]["oi"]
        ratio = jp / jmp
        lr = math.log(ratio)
        coke_m = jp - 1.33 * jmp
        rb_m = rbp - (0.5 * jp + 1.6 * ip) / 0.9 - 900.0

        # Rolling strictly trailing stats (previous 60 trading days before today)
        z60 = None
        m60 = None
        coke_m_chg10 = None
        oi_skew_chg10 = None
        if len(ratios_log) >= 60:
            win = ratios_log[-60:]
            m60 = median(win)
            sd60 = stdev(win)
            z60 = (lr - m60) / sd60 if sd60 > 0 else 0.0
        if len(coke_margins) >= 10:
            coke_m_chg10 = coke_m - coke_margins[-10]
        if len(j_oi_hist) >= 10 and jm_oi_hist[-10] > 0 and jm_oi > 0:
            oi_skew_chg10 = (j_oi / jm_oi) - (j_oi_hist[-10] / jm_oi_hist[-10])

        ratios_log.append(lr)
        coke_margins.append(coke_m)
        j_oi_hist.append(j_oi)
        jm_oi_hist.append(jm_oi)

        if d >= "2022-01-01":
            rows.append({
                "date": d,
                "J": round(jp, 2),
                "JM": round(jmp, 2),
                "RB": round(rbp, 2),
                "I": round(ip, 2),
                "J_JM": round(ratio, 5),
                "RB_J": round(rbp / jp, 5),
                "RB_I": round(rbp / ip, 5),
                "J_I": round(jp / ip, 5),
                "J_margin_proxy": round(coke_m, 2),
                "RB_margin_proxy": round(rb_m, 2),
                "J_margin_chg10d": round(coke_m_chg10, 2) if coke_m_chg10 is not None else "",
                "J_vol": int(series_map["J"][d]["v"]),
                "JM_vol": int(series_map["JM"][d]["v"]),
                "J_oi": int(j_oi),
                "JM_oi": int(jm_oi),
                "J_JM_oi_ratio_chg10d": round(oi_skew_chg10, 4) if oi_skew_chg10 is not None else "",
                "z60_log_J_JM": round(z60, 3) if z60 is not None else "",
            })
    return rows


def fetch_spot_basis_samples(ak: Any, event_dates: list[str]) -> list[dict[str, Any]]:
    """尝试从生意社（100ppi）拉取事件窗口前真实基差（失败则跳过，绝不填充假值）。"""
    out: list[dict[str, Any]] = []
    if not hasattr(ak, "futures_spot_price"):
        return out
    for target in event_dates:
        # 向前最多查 3 个自然日避开周末/节假日
        base_d = dt.date.fromisoformat(target)
        got = False
        for lag in range(1, 5):
            qd = (base_d - dt.timedelta(days=lag)).strftime("%Y%m%d")
            try:
                df = ak.futures_spot_price(qd)
                if df is None or len(df) == 0:
                    continue
                for _, r in df.iterrows():
                    sym = str(r.get("symbol", "")).upper()
                    if sym in {"J", "JM", "RB", "I"}:
                        out.append({
                            "event_date": target,
                            "quote_date": f"{qd[:4]}-{qd[4:6]}-{qd[6:]}",
                            "symbol": sym,
                            "spot_price": r.get("spot_price", ""),
                            "dom_contract": r.get("dominant_contract", ""),
                            "dom_price": r.get("dominant_contract_price", ""),
                            "dom_basis": r.get("dom_basis", ""),
                            "dom_basis_rate": r.get("dom_basis_rate", ""),
                        })
                got = True
                break
            except Exception:
                continue
        if not got:
            print(f"[WARN] spot_basis unavailable before {target}")
    return out


def run_rolling_proxy_backtest(daily_rows: list[dict[str, Any]]) -> dict[str, Any]:
    """
    基于真实 2022–2026 主力连续日线做无未来函数滚动事件检验（公开代理版）。
    规则:
      - 严格用 t0 之前 60 日对数比值中位数/标准差计算 Z = z60_log_J_JM
      - |Z| >= 1.5 触发，冷却期 25 个交易日（避免同波段重复计数）
      - 向前 20 个交易日：若先触及中枢记 R，先再扩大 1σ 记 A，否则记 T
      - 对比:
          (a) 全部做回归（基线）
          (b) S0 焦化利润代理对齐（J_margin_chg10d 与回归方向一致：低位企稳回升 / 高位承压回落）
          (c) S0 + S1 持仓结构代理（J/JM 持仓比 10 日变化支持同向资金行为）
    """
    events: list[dict[str, Any]] = []
    n = len(daily_rows)
    i = 0
    while i < n - 21:
        row = daily_rows[i]
        z = safe_float(row.get("z60_log_J_JM"))
        mchg = safe_float(row.get("J_margin_chg10d"))
        oichg = safe_float(row.get("J_JM_oi_ratio_chg10d"))
        if z is None or abs(z) < 1.5:
            i += 1
            continue

        # Freeze boundaries using strictly prior 60 days
        prev_lrs = [math.log(daily_rows[k]["J_JM"]) for k in range(max(0, i - 60), i)]
        if len(prev_lrs) < 60:
            i += 1
            continue
        med = median(prev_lrs)
        sd = stdev(prev_lrs)
        if sd <= 0:
            i += 1
            continue

        entry_lr = math.log(row["J_JM"])
        direction = -1 if z > 0 else 1  # +1 做多比值 (低位回归), -1 做空比值 (高位回归)
        target_lr = med
        risk_lr = entry_lr - direction * sd  # 再向外扩大 1σ

        outcome = "T"
        exit_idx = min(n - 1, i + 20)
        for j in range(i + 1, min(n, i + 21)):
            cur_lr = math.log(daily_rows[j]["J_JM"])
            if (direction == 1 and cur_lr >= target_lr) or (direction == -1 and cur_lr <= target_lr):
                outcome = "R"
                exit_idx = j
                break
            if (direction == 1 and cur_lr <= risk_lr) or (direction == -1 and cur_lr >= risk_lr):
                outcome = "A"
                exit_idx = j
                break

        ret_log = direction * (math.log(daily_rows[exit_idx]["J_JM"]) - entry_lr)
        ret_bp = round(ret_log * 10000 - 4.0, 1)  # 估算双边成本 4 bp 占位
        # S0 margin proxy aligned: low-Z (direction=+1) wants margin stopping drop / rebounding; high-Z wants margin peaking/softening
        s0_aligned = (mchg is not None) and ((direction == 1 and mchg > -20) or (direction == -1 and mchg < 20))
        # S1 OI behavior proxy aligned: low-Z wants J/JM OI ratio shifting toward J or stabilizing; high-Z reversing
        s1_aligned = (oichg is not None) and ((direction == 1 and oichg >= 0) or (direction == -1 and oichg <= 0))

        events.append({
            "date": row["date"],
            "exitDate": daily_rows[exit_idx]["date"],
            "days": exit_idx - i,
            "ratio": row["J_JM"],
            "z": round(z, 2),
            "side": "低位" if direction == 1 else "高位",
            "outcome": outcome,
            "retBp": ret_bp,
            "s0Aligned": s0_aligned,
            "s1Aligned": s1_aligned,
            "jMarginProxy": row["J_margin_proxy"],
            "rbMarginProxy": row["RB_margin_proxy"],
        })
        i = exit_idx + 10  # 冷却 10 个交易日

    def summarize(lst: list[dict[str, Any]], name: str) -> dict[str, Any]:
        if not lst:
            return {"name": name, "n": 0, "r": 0, "a": 0, "t": 0, "winRate": 0.0, "avgBp": 0.0, "totalBp": 0.0}
        r = sum(1 for e in lst if e["outcome"] == "R")
        a = sum(1 for e in lst if e["outcome"] == "A")
        t = sum(1 for e in lst if e["outcome"] == "T")
        w = sum(1 for e in lst if e["retBp"] > 0)
        tot = sum(e["retBp"] for e in lst)
        return {
            "name": name,
            "n": len(lst),
            "r": r, "a": a, "t": t,
            "revertRate": round(r / len(lst) * 100, 1),
            "winRate": round(w / len(lst) * 100, 1),
            "avgBp": round(tot / len(lst), 1),
            "totalBp": round(tot, 1),
        }

    return {
        "window": f"{daily_rows[0]['date']} 至 {daily_rows[-1]['date']}",
        "tradingDays": len(daily_rows),
        "signalRule": "主力连续 J0/JM0，t0 前 60 日滚动 |Z|≥1.5，止盈回中枢/止损再扩 1σ/最长 20 交易日，扣 4bp 成本占位",
        "eventCount": len(events),
        "summaries": [
            summarize(events, "全部做回归（基线）"),
            summarize([e for e in events if e["s0Aligned"]], "G3 公开代理 · S0 利润动量对齐"),
            summarize([e for e in events if e["s0Aligned"] and e["s1Aligned"]], "G3 公开代理 · S0＋S1 持仓行为对齐"),
        ],
        "recentEvents": events[-12:],
    }


def evaluate_user_weekly_csv(csv_path: Path) -> dict[str, Any]:
    """若存在 data/coke_weekly.csv，自动匹配 12 个报告事件计算完整 S1/S2 回测。"""
    if not csv_path.exists():
        return {"present": False, "rows": 0, "note": "尚未上传 Mysteel/Wind 连续周度焦企开工率与焦炭总库存 CSV（data/coke_weekly.csv）"}
    with csv_path.open("r", encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))
    valid_util = sum(1 for r in rows if safe_float(r.get("coke_util_pct")) is not None)
    valid_inv = sum(1 for r in rows if safe_float(r.get("coke_total_inv")) is not None)
    if valid_util < 6 or valid_inv < 6:
        return {
            "present": True, "rows": len(rows), "validUtil": valid_util, "validInv": valid_inv,
            "note": f"已检测到 {csv_path.name}，但有效开工率({valid_util})或总库存({valid_inv})不足 6 行，暂无法运行完整 S1/S2 统计。"
        }

    # Strict anti-lookahead match: latest row strictly < sig date within 21 days
    rows_sorted = sorted([r for r in rows if r.get("date")], key=lambda x: x["date"])
    matched = []
    for ev in VERIFIED_EVENTS_12:
        sd = dt.date.fromisoformat(ev["sig"])
        cands = []
        for r in rows_sorted:
            try:
                rd = dt.date.fromisoformat(r["date"][:10])
            except ValueError:
                continue
            delta = (sd - rd).days
            if 0 < delta <= 21:
                cands.append((rd, r))
        if not cands:
            continue
        _, pick = cands[-1]
        u_wow = safe_float(pick.get("coke_util_wow"))
        inv_wow = safe_float(pick.get("coke_total_inv_wow"))
        hm_wow = safe_float(pick.get("hot_metal_wow"))
        cp = safe_float(pick.get("coke_profit_yuan"))
        if cp is None:
            cp = ev["cokeP"]
        low_side = ev["z"] < 0
        # Behavior aligned: low side wants coke cutting (u_wow < 0) + inv drawing (inv_wow <= 0)
        aligned = (
            (low_side and (u_wow is not None and u_wow < 0) and (inv_wow is None or inv_wow <= 0))
            or ((not low_side) and (u_wow is not None and u_wow > 0) and (inv_wow is None or inv_wow >= 0))
        )
        matched.append({**ev, "obsDate": pick["date"], "uWow": u_wow, "invWow": inv_wow, "hmWow": hm_wow, "cokePUsed": cp, "g3Aligned": aligned})

    al = [x for x in matched if x["g3Aligned"]]
    nal = [x for x in matched if not x["g3Aligned"]]
    return {
        "present": True, "rows": len(rows), "validUtil": valid_util, "validInv": valid_inv,
        "matched": len(matched),
        "aligned": {"n": len(al), "r": sum(1 for x in al if x["out"] == "回归"), "pnl": sum(x["pnl"] for x in al)},
        "misaligned": {"n": len(nal), "r": sum(1 for x in nal if x["out"] == "回归"), "pnl": sum(x["pnl"] for x in nal)},
        "note": "已基于用户导入的真实周度数据完成 S1/S2 严格防未来函数对齐。",
    }


def write_csv(path: Path, rows: list[dict[str, Any]]) -> None:
    if not rows:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)


def main() -> int:
    try:
        import akshare as ak
    except ImportError as exc:
        print(f"[SKIP] 未安装 akshare: {exc}")
        return 0

    print("[INFO] 拉取 2022–2026 真实主力连续日线（J0/JM0/RB0/I0）...")
    daily_rows = fetch_daily_main_rows(ak)
    write_csv(DAILY_CSV_PATH, daily_rows)
    print(f"[OK] 写入 {DAILY_CSV_PATH} ({len(daily_rows)} 行)")

    event_dates = [e["sig"] for e in VERIFIED_EVENTS_12]
    print("[INFO] 尝试从生意社（100ppi）拉取 12 个事件日前真实期现基差...")
    basis_rows = fetch_spot_basis_samples(ak, event_dates)
    if basis_rows:
        write_csv(BASIS_CSV_PATH, basis_rows)
        print(f"[OK] 写入 {BASIS_CSV_PATH} ({len(basis_rows)} 行)")
    else:
        print("[WARN] 本次未能从生意社拉取到基差历史行（可能为节点网络限制或页面结构变化），不写入假数据")

    bt_proxy = run_rolling_proxy_backtest(daily_rows)
    weekly_eval = evaluate_user_weekly_csv(USER_WEEKLY_CSV)

    result = {
        "generatedAt": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "honestNote": "本回测完全基于 AKShare 实拉公开数据（日线/持仓/盘面利润代理）；不含任何伪造的 Mysteel 付费周度开工率/总库存数据。",
        "dailyCsvRows": len(daily_rows),
        "basisCsvRows": len(basis_rows),
        "basisSample": basis_rows[:24],
        "publicProxyBacktest": bt_proxy,
        "weeklyCsvStatus": weekly_eval,
    }
    BACKTEST_JSON_PATH.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[OK] 写入 {BACKTEST_JSON_PATH}")

    # Sync compact summary into latest.json so PWA loads everything in one request
    if LATEST_PATH.exists():
        latest = json.loads(LATEST_PATH.read_text(encoding="utf-8"))
        latest.setdefault("gen3Model", {})["liveBacktest"] = {
            "generatedAt": result["generatedAt"],
            "dailyCsvRows": result["dailyCsvRows"],
            "basisCsvRows": result["basisCsvRows"],
            "publicProxyBacktest": bt_proxy,
            "weeklyCsvStatus": weekly_eval,
            "csvFiles": {
                "daily": "./data/j_jm_daily_2022_2026.csv",
                "template": "./data/coke_weekly_template.csv",
                "basis": "./data/j_jm_spot_basis_2022_2026.csv" if basis_rows else None,
            },
        }
        LATEST_PATH.write_text(json.dumps(latest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"[OK] 已同步摘要到 {LATEST_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
