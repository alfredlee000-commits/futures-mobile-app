"""Daily bars keyed by contract and trading date. Never infer closes from another price."""
import datetime as dt
import math

CST = dt.timezone(dt.timedelta(hours=8))
CODES = ("J", "JM", "RB", "I")
PAIRS = ("J/JM", "RB/JM", "RB/J", "RB/I", "J/I")
MONTHS = ("01", "05", "09")
BASIS = "fixed-close-v1"


def completed_day(now):
    # Night session is attributed to a future trade date. Exclude unfinished bars.
    day = now.date()
    if now.hour < 15:
        day -= dt.timedelta(days=1)
    while day.weekday() >= 5:
        day -= dt.timedelta(days=1)
    return day.isoformat()


def number(x):
    try:
        n = float(x)
        return n if math.isfinite(n) else None
    except (ValueError, TypeError):
        return None


def bars(df, end):
    import pandas as pd
    if df is None or df.empty:
        return {}
    def field(*keys):
        return next((k for k in keys if k in df.columns), None)
    day, px = field("date", "日期", "交易日期"), field("close", "收盘价", "收盘")
    if not day or not px:
        raise ValueError("缺日期或收盘价字段")
    vol, oi = field("volume", "成交量"), field("hold", "openInterest", "持仓量")
    out = {}
    for row in df.to_dict("records"):
        date = pd.to_datetime(str(row[day]), errors="coerce")
        if pd.isna(date) or date.weekday() >= 5:
            continue
        d = date.date().isoformat()
        price = number(row[px])
        if d > end or price is None or price <= 0:
            continue
        bar = {"close": price, "volume": number(row.get(vol)), "oi": number(row.get(oi))}
        if d in out and out[d] != bar:
            raise ValueError(f"{d} 同一合约有冲突记录")
        out[d] = bar
    return dict(sorted(out.items()))


def fixed(ak, ym, end):
    result = {}
    for code in CODES:
        symbol = code + ym
        try:
            result[code] = bars(ak.futures_zh_daily_sina(symbol=symbol), end)
        except Exception as exc:
            print(f"[WARN] {symbol}: {exc}")
            result[code] = {}
        if not result[code]:
            print(f"[WARN] {symbol} 无可用收盘价")
    return result


def ratio_series(book, pair):
    a, b = pair.split("/")
    return [{"d": d, "a": book[a][d]["close"], "b": book[b][d]["close"],
             "v": book[a][d]["close"] / book[b][d]["close"]}
            for d in sorted(book[a].keys() & book[b].keys())]
