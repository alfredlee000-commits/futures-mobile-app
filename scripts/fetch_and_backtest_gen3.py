#!/usr/bin/env python3
"""按同一固定合约两腿收盘计算历史分布和 G3。原报告事件只用于历史复核。"""
from __future__ import annotations

import csv
import datetime as dt
import json
import math
from concurrent.futures import ThreadPoolExecutor
from collections import defaultdict

if __package__:
    from . import contract_closes as cc, research
else:
    import contract_closes as cc, research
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


def delivery(ym):
    return dt.date(2000 + int(ym[:2]), int(ym[2:]), 1)


def window(ym):
    d = delivery(ym)
    return dt.date(d.year - int(d.month==1), (d.month-5)%12+1, 1), d-dt.timedelta(days=7)


def contract_rows(ym, book):
    # All statistics and all exits must stay inside one fixed delivery.
    first, last = window(ym)
    dates = sorted(set.intersection(*(set(book[k]) for k in cc.CODES)))
    rows, logs, margins, oi_ratios = [], [], [], []
    for day in dates:
        if day > last.isoformat():
            break
        px = {k: book[k][day]["close"] for k in cc.CODES}
        vol = {k: book[k][day]["volume"] for k in cc.CODES}
        oi = {k: book[k][day]["oi"] for k in cc.CODES}
        ratios = {}
        for pair in cc.PAIRS:
            a,b = pair.split("/")
            ratios[pair.replace("/", "_")] = px[a]/px[b]
        lr = math.log(ratios["J_JM"])
        margin = px["J"]-1.33*px["JM"]
        skew = oi["J"]/oi["JM"] if oi["J"] is not None and (oi["JM"] or 0)>0 else None
        sd = stdev(logs[-60:]) if len(logs)>=60 else 0
        z = (lr-median(logs[-60:]))/sd if sd else None
        if day >= first.isoformat():
            rows.append({
                "date": day, "contractYm": ym, "priceField": "close", **px, **ratios,
                **{k+"_vol":vol[k] for k in cc.CODES}, "J_oi":oi["J"], "JM_oi":oi["JM"],
                "J_margin_proxy":round(margin, 2),
                "RB_margin_proxy":round(px["RB"]-(0.5*px["J"]+1.6*px["I"])/0.9-900,2),
                "J_margin_chg10d":round(margin-margins[-10], 2) if len(margins)>=10 else None,
                "J_JM_oi_ratio_chg10d": (skew-oi_ratios[-10] if skew is not None and
                    len(oi_ratios)>=10 and oi_ratios[-10] is not None else None),
                "z60_log_J_JM":z, "median_log":median(logs[-60:]) if sd else None,
                "sd_log":sd if sd else None,
            })
        logs.append(lr)
        margins.append(margin)
        oi_ratios.append(skew)
    return rows


def fetch_history(ak, end):
    end_date = dt.date.fromisoformat(end)
    months = [f"{y%100:02d}{m}" for y in range(2016, end_date.year+2) for m in cc.MONTHS]
    months = [ym for ym in months if window(ym)[0] <= end_date]
    books=research.read_books(end)
    def load(ym):
        book=books[ym]
        if not all(book.values()) or delivery(ym)>end_date:
            for k,series in cc.fixed(ak,ym,end).items():
                for d,bar in series.items():
                    book[k].setdefault(d,bar)
        return contract_rows(ym,book)

    with ThreadPoolExecutor(max_workers=3) as pool:
        batches = list(pool.map(load, months))
    missing = [ym for ym, batch in zip(months,batches) if not batch]
    return [row for batch in batches for row in batch], missing


def quantiles(rows, end):
    results = {}
    for mm in cc.MONTHS:
        # Latest ten completed delivery years, never include future days or the live contract.
        year = int(end[:4]) - int(end[5:7] <= mm)
        selected = [r for r in rows if r["contractYm"].endswith(mm) and
                    year-9 <= delivery(r["contractYm"]).year <= year]
        stats = {}
        for pair in cc.PAIRS:
            a,b = pair.split("/")
            valid = [r for r in selected if min(r[a+"_vol"] or 0,r[b+"_vol"] or 0)>=100]
            if not valid:
                continue
            values = sorted(r[a]/r[b] for r in valid)
            def pct(p):
                pos = (len(values)-1)*p/100
                i = int(pos)
                return values[i] + (values[math.ceil(pos)]-values[i])*(pos-i)
            stats[pair] = {"n":len(values), "from":valid[0]["date"], "to":valid[-1]["date"],
                           "contracts":sorted(set(r["contractYm"] for r in valid)),
                           **{f"p{p}":pct(p) for p in (10,25,50,75,90)}}
        results["m"+mm] = stats
    return results


def fetch_spot_basis_samples(ak: Any, event_dates: list[str]) -> list[dict[str, Any]]:
    """尝试从生意社（100ppi）拉取事件窗口前真实基差（失败则跳过，绝不填充假值）。"""
    out=[]
    lookup={e['sig']:e['c'] for e in VERIFIED_EVENTS_12}
    books=research.read_books(max(event_dates))
    cache={}
    if BASIS_CSV_PATH.exists():
        with BASIS_CSV_PATH.open(encoding='utf-8-sig') as f:
            for row in csv.DictReader(f):
                cache[row['event_date'],row['symbol']]=row
    for target in event_dates:
        ym=lookup[target]
        remaining=set(cc.CODES)
        def add(sym,day,spot):
            bar=books[ym][sym].get(day)
            value=cc.number(spot)
            if sym not in remaining or not bar or not value or value<=0 or day>=target:
                return
            remaining.remove(sym)
            out.append(dict(event_date=target,quote_date=day,symbol=sym,spot_price=value,
                            contract=sym+ym,close=bar['close'],basis=value-bar['close'],
                            source='100ppi',priceField='close'))
        for sym in cc.CODES:
            row=cache.get((target,sym))
            if row:
                add(sym,row['quote_date'],row['spot_price'])
        for lag in range(1,6):
            if not remaining or not hasattr(ak,'futures_spot_price'):
                break
            day=(dt.date.fromisoformat(target)-dt.timedelta(days=lag)).isoformat()
            if not any(day in books[ym][sym] for sym in remaining):
                continue
            try:
                frame=ak.futures_spot_price(day.replace('-',''))
                for r in frame.to_dict('records'):
                    if str(r.get('date','')).replace('-','')[:8]!=day.replace('-',''):
                        continue
                    sym=str(r['symbol']).upper()
                    if sym in remaining:
                        add(sym,day,r.get('spot_price'))
            except Exception as exc:
                print('[WARN] spot',day,str(exc)[:100])
    out.sort(key=lambda x:(x['event_date'],x['symbol']))
    return out


def contract_events(daily_rows):
    """退出后第十个交易日起可再入场。每笔保留完整的同合约观察期。"""
    if len({r["contractYm"] for r in daily_rows}) > 1:
        raise ValueError("禁止跨合约窗口")
    events = []
    n = len(daily_rows)
    i = 0
    while i + 20 < n:
        row = daily_rows[i]
        z = safe_float(row["z60_log_J_JM"])
        mchg = safe_float(row["J_margin_chg10d"])
        oichg = safe_float(row["J_JM_oi_ratio_chg10d"])
        if z is None or abs(z)<1.5:
            i += 1
            continue
        med, sd = row["median_log"], row["sd_log"]
        if not sd or med is None:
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
            "date": row["date"], "contractYm": row["contractYm"],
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

    return events


def run_rolling_proxy_backtest(daily_rows, start="2022-01-01"):
    by_month = defaultdict(list)
    for row in daily_rows:
        if row.get("priceField") != "close":
            raise ValueError("缺少收盘价标识")
        if row["date"] >= start:
            by_month[row["contractYm"]].append(row)
    events = [e for batch in by_month.values() for e in contract_events(batch)]
    daily_rows = [r for batch in by_month.values() for r in batch]
    if not daily_rows:
        raise ValueError("所选时段无固定合约收盘价")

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
        "signalRule": "固定同交割月 J/JM 收盘价，不跨合约，t0 前 60 日滚动 |Z|≥1.5，止盈回中枢/止损再扩 1σ/最长 20 交易日，扣 4bp 成本占位",
        "eventCount": len(events),
        "summaries": [
            summarize(events, "全部做回归（基线）"),
            summarize([e for e in events if e["s0Aligned"]], "G3 公开代理 · S0 利润动量对齐"),
            summarize([e for e in events if e["s0Aligned"] and e["s1Aligned"]], "G3 公开代理 · S0＋S1 持仓行为对齐"),
        ],
        "events": events, "recentEvents": events[-12:],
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
    rows_sorted = sorted([r for r in rows if r.get("date") and r.get("published") and r.get("source_note")], key=lambda x: x["published"])
    matched = []
    for ev in VERIFIED_EVENTS_12:
        sd = dt.date.fromisoformat(ev["sig"])
        cands = []
        for r in rows_sorted:
            try:
                rd = dt.date.fromisoformat(r["date"][:10])
                if not rd <= dt.date.fromisoformat(r["published"][:10]) < sd:
                    continue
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
        if u_wow is None or inv_wow is None:
            continue
        hm_wow = safe_float(pick.get("hot_metal_wow"))
        cp = safe_float(pick.get("coke_profit_yuan"))
        if cp is None:
            cp = ev["cokeP"]
        low_side = ev["z"] < 0
        # Behavior aligned: low side wants coke cutting (u_wow < 0) + inv drawing (inv_wow <= 0)
        aligned = (
            (low_side and (u_wow is not None and u_wow < 0) and (inv_wow <= 0))
            or ((not low_side) and (u_wow is not None and u_wow > 0) and (inv_wow >= 0))
        )
        matched.append({**ev, "obsDate": pick["date"], "uWow": u_wow, "invWow": inv_wow, "hmWow": hm_wow, "cokePUsed": cp, "g3Aligned": aligned})

    al = [x for x in matched if x["g3Aligned"]]
    nal = [x for x in matched if not x["g3Aligned"]]
    return {
        "present": True, "rows": len(rows), "validUtil": valid_util, "validInv": valid_inv,
        "matched": len(matched),
        "aligned": {"n": len(al), "r": sum(1 for x in al if x["out"] == "回归"), "pnl": sum(x["pnl"] for x in al)},
        "misaligned": {"n": len(nal), "r": sum(1 for x in nal if x["out"] == "回归"), "pnl": sum(x["pnl"] for x in nal)},
        "note": "已对原报告历史事件分组。",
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
        return 1

    end = cc.completed_day(dt.datetime.now(cc.CST))
    daily_rows, missing = fetch_history(ak, end)
    if not daily_rows:
        raise RuntimeError("固定合约历史缺失，停止发布")
    print(f"[INFO] 固定合约收盘价 {len(daily_rows)} 行，缺失 {missing}")
    stats = quantiles(daily_rows, end)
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
    extended=run_rolling_proxy_backtest(daily_rows,"2015-09-01")
    weekly_eval = evaluate_user_weekly_csv(USER_WEEKLY_CSV)

    result = {
        "generatedAt": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "ratioBasis":cc.BASIS, "quantiles":stats, "missing":missing,
        "honestNote": "本回测基于交易所归档及新浪固定合约公开数据（日线/持仓/盘面利润代理）；不含任何伪造的 Mysteel 付费周度开工率/总库存数据。",
        "dailyCsvRows": len(daily_rows),
        "basisCsvRows": len(basis_rows),
        "basisSample": basis_rows[:24],
        "publicProxyBacktest": bt_proxy,
        "extendedProxy": extended,
        "weeklyCsvStatus": weekly_eval,
    }
    BACKTEST_JSON_PATH.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"[OK] 写入 {BACKTEST_JSON_PATH}")

    # Sync compact summary into latest.json so PWA loads everything in one request
    if LATEST_PATH.exists():
        latest = json.loads(LATEST_PATH.read_text(encoding="utf-8"))
        latest.setdefault("gen3Model", {})["liveBacktest"] = {
            "generatedAt": result["generatedAt"],
            "ratioBasis":cc.BASIS, "quantiles":stats, "missing":missing,
            "dailyCsvRows": result["dailyCsvRows"],
            "basisCsvRows": result["basisCsvRows"],
            "publicProxyBacktest": bt_proxy,
            "extendedProxy": {k: extended[k] for k in ("window","tradingDays","eventCount","summaries")},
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
