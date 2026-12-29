#!/usr/bin/env python3
"""盘后更新。主连仅供行情、螺纹利润观察。比值只用同日、同交割年月的固定合约收盘价。"""
import argparse
import datetime as dt
import json
import statistics
from pathlib import Path

if __package__:
    from . import contract_closes as cc, research, desk, ifind, hithink
else:
    import contract_closes as cc, research, desk, ifind, hithink

DATA_PATH = Path(__file__).resolve().parents[1] / "public/data/latest.json"


def upcoming_159_months(ref):
    # 月份面板保留临近交割的合约，159 观察按原有 15 日规则提前切换。
    seq = [dt.date(y, m, 1) for y in range(ref.year, ref.year + 3) for m in (1, 5, 9)]
    mapping = {mm: next(d.strftime("%y%m") for d in seq
                        if d > ref and d.strftime("%m") == mm) for mm in cc.MONTHS}
    front, nxt = [d.strftime("%y%m") for d in seq if d > ref + dt.timedelta(days=15)][:2]
    return front, nxt, mapping


def update_dataset(data, ak, now, *, publish=False):
    end = cc.completed_day(now)
    meta = data["meta"]
    main = {}
    for item in data["contracts"]:
        code = item["code"]
        try:
            values = cc.bars(ak.futures_main_sina(symbol=code+"0"), end)
        except Exception as exc:
            print(f"[WARN] {code}0: {exc}")
            values = {}
        if not values or max(values) < (item.get("updatedAt") or ""):
            item["status"] = "stale"
            continue
        main[code] = values
        dates = list(values)
        last = dates[-1]
        p = values[last]["close"]
        prev = values[dates[-2]]["close"] if len(dates) > 1 else None
        item.update(contract=code+"0", price=p, prevPrice=prev, priceField="close",
                    changePct=round((p/prev-1)*100, 2) if prev else None,
                    volume=values[last]["volume"], openInterest=values[last]["oi"], updatedAt=last,
                    history=[{"d": d, "p": values[d]["close"]} for d in dates[-60:]])

    front, nxt, mapping = upcoming_159_months(dt.date.fromisoformat(end))
    books = {ym: cc.fixed(ak, ym, end) for ym in mapping.values()}
    added = {}
    conflicts = set()
    for key, source, adapter in (("ifind", "iFinD", ifind), ("hithink", "同花顺金融数据 API", hithink)):
        provider = adapter.apply(books, end)
        added.update({name: source for name in provider.get("added", [])})
        conflicts.update(provider.get("conflicts", []))
        meta["sources"][key] = provider
        print(provider["note"])
    extras = "、".join(sorted(set(added.values())))
    observed = [max(v) for b in [main, *books.values()] for v in b.values() if v]
    if not observed:
        raise RuntimeError("所有行情源均不可用，保留上一版")
    market = max(observed + [meta["cutoffs"].get("market") or ""])
    for item in data["contracts"]:
        item["status"] = "live" if item["code"] in main and item["updatedAt"] == market else "stale"
    ok = sum(item["status"] == "live" for item in data["contracts"])
    if all(k in main for k in ("RB", "J", "I")):
        hist = []
        for d in sorted(main["RB"].keys() & main["J"].keys() & main["I"].keys())[-60:]:
            p = main["RB"][d]["close"] - (0.5*main["J"][d]["close"] + 1.6*main["I"][d]["close"])/0.9 - 900
            hist.append({"d": d, "v": round(p, 2)})
        if hist:
            data["rebarProfit"].update(latest=hist[-1]["v"], updatedAt=hist[-1]["d"], history=hist)

    count = 0
    for pair in data["ratios"]:
        key = pair["key"]
        for obsolete in ("mainLatest", "mainUpdatedAt", "history"):
            pair.pop(obsolete, None)
        for mm, ym in mapping.items():
            hist = cc.ratio_series(books[ym], key)[-61:]
            last = hist[-1] if hist and hist[-1]["d"] == market else None
            cell = {"contractYm": ym, "priceField": "close", "status": "live" if last else "missing",
                    "updatedAt": market if last else None, "latest": last["v"] if last else None,
                    "closes": {k: last[n] for k, n in zip(key.split("/"), ("a","b"))} if last else {},
                    "history": hist}
            cell["sources"] = {k: added.get(k+ym, "新浪") for k in cell["closes"]}
            cell["conflict"] = any(k+ym in conflicts for k in cell["closes"])
            pair["m"+mm] = cell
            count += int(bool(last))
    if count == 0:
        raise RuntimeError("无同日固定合约收盘价配对，保留上一版")
    j = next(p for p in data["ratios"] if p["key"] == "J/JM")
    f, n = j["m"+front[2:]], j["m"+nxt[2:]]
    h = n["history"] if n["status"] == "live" else []
    cycle = data["cycle159"]
    cycle.update(currentContract=nxt, currentDate=n["updatedAt"], currentRatio=n["latest"],
                 priceField="close", frontContract=front, frontRatio=f["latest"], history=h,
                 median20d=statistics.median(t["v"] for t in h[-20:]) if len(h)>=20 else None)
    snap = data["research"]["snapshot2705"]
    snap.pop("live", None)
    if "2705" in books and all(market in v for v in books["2705"].values()):
        snap["live"] = {"updatedAt": market, "contractYm": "2705", "priceField": "close",
                        "prices": {k: v[market]["close"] for k,v in books["2705"].items()},
                        "ratios": {p["key"]:p["m05"]["latest"] for p in data["ratios"]}}

    mode = "live" if ok == 8 and count == 15 and market == end and not (added or conflicts) else "partial"
    label = f"行情日 {market} · 主连 {ok}/8 · 固定合约收盘比值 {count}/15"
    if added:
        label += f" · {extras} 补 {len(added)} 个收盘，缺量仓，不估算相关手数"
    if conflicts:
        label += f" · {len(conflicts)} 个收盘不一致，保留原来源并暂停相关信号"
    if market != end:
        label += " · 未取得更新交易日，请核实休市或延迟"
    source_label = f"新浪与{extras} " if added else "AKShare 新浪"
    meta.update(ratioBasis=cc.BASIS, dataMode=mode, dataModeLabel=label,
                generatedAt=now.astimezone(dt.timezone.utc).isoformat(timespec="seconds"))
    meta["cutoffs"].update(market=market, ratios=market)
    meta["sources"].update(
        futures_main=dict(status="live" if ok==8 else "partial", updatedAt=market, note=f"主连收盘价 {ok}/8，仅作行情参考"),
        ratios=dict(status=mode, updatedAt=market, note=f"{source_label}固定合约收盘价 {count}/15"),
        cycle159=dict(status=n["status"], updatedAt=n["updatedAt"], note=f"{nxt} 固定合约收盘比"))
    print(label, mapping)
    data.pop("lab",None)
    data.pop("desk",None)
    if publish:
        validate_schema(data)
        lab,events = research.build(data,books,end)
        for r in data["ratios"]:
            for mm in cc.MONTHS:
                key="m"+mm
                if r[key]["conflict"]:
                    lab["months"][key]["pairs"][r["key"]].update(valid=False,conflict=True)
        data["lab"]=research.add_summaries(lab,events)
        desk.build(data,online=True)
        research.save_events(events)
        print("Research",lab["signals"],"first extremes",lab["events"],"entries",lab["gaps"],"censored")
    return data


def validate_schema(data):
    if len(data["contracts"]) != 8 or sorted(p["key"] for p in data["ratios"]) != sorted(cc.PAIRS):
        raise ValueError("行情或比值组不完整")
    if data["meta"].get("ratioBasis") != cc.BASIS:
        raise ValueError("需要重新抓取固定合约收盘价")
    for mm in cc.MONTHS:
        prices = {}
        month = None
        for r in data["ratios"]:
            cell = r["m"+mm]
            ym = cell["contractYm"]
            if not ym.endswith(mm) or month not in (None, ym) or cell["priceField"] != "close":
                raise ValueError("交割月或价格字段错误")
            month = ym
            if cell["status"] != "live":
                if cell["latest"] is not None or cell["closes"]:
                    raise ValueError("缺失合约带有旧数值")
                continue
            a,b = r["key"].split("/")
            p = cell["closes"]
            if cell["updatedAt"] != data["meta"]["cutoffs"]["market"] or p[a]/p[b] != cell["latest"]:
                raise ValueError("价格日期或比值错误")
            for code, value in p.items():
                if value <= 0 or prices.setdefault(code,value) != value:
                    raise ValueError("同一合约收盘价冲突")
            for row in cell["history"]:
                if row["a"]/row["b"] != row["v"]:
                    raise ValueError("历史比值错误")


def current(data, now):
    expected = cc.completed_day(now)
    meta = data["meta"]
    if (meta.get("dataMode") != "live" or meta["cutoffs"].get("market") != expected
            or data.get("lab", {}).get("date") != expected or data.get("desk", {}).get("date") != expected):
        return False
    validate_schema(data)
    return (all(r["m"+m]["status"]=="live" for m in cc.MONTHS for r in data["ratios"])
            and all(x["status"]=="live" and x["updatedAt"]==expected for x in data["contracts"]))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--validate-only", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--is-current", action="store_true")
    args = parser.parse_args()
    data = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    if args.is_current:
        ready = current(data, dt.datetime.now(cc.CST))
        print("Last market date", data["meta"]["cutoffs"]["market"], "complete", ready)
        raise SystemExit(0 if ready else 1)
    if not args.validate_only:
        import akshare as ak
        update_dataset(data, ak, dt.datetime.now(cc.CST), publish=not args.dry_run)
    validate_schema(data)
    if not args.dry_run and not args.validate_only:
        DATA_PATH.write_text(json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False)+"\n", encoding="utf-8")


if __name__ == "__main__":
    main()
