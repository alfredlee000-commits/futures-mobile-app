"""Opt-in 同花顺金融数据 API. Never read mobile login credentials or log HTTP payloads."""
import datetime as dt
import os

if __package__:
    from . import contract_closes as cc, ifind
else:
    import contract_closes as cc, ifind

API = 'https://fuyao.aicubes.cn/api/futures/prices/daily'
LABEL = '同花顺金融数据 API'


def midnight_ms(day):
    midnight = dt.datetime.combine(dt.date.fromisoformat(day), dt.time.min, tzinfo=cc.CST)
    return int(midnight.timestamp()) * 1000


def decode(payload, symbol, start):
    if str(payload.get('code')) != '0':
        raise ValueError('provider error')
    data = payload.get('data')
    if not data:
        return None
    if data.get('interval') != '1d' or str(data.get('thscode')).upper() != symbol:
        raise ValueError('unexpected contract or period')
    closes = set()
    for bar in data.get('item') or []:
        stamp = bar.get('timestamp')
        if type(stamp) is not int or not start <= stamp < start + 86400000:
            continue
        raw = bar.get('close_price')
        value = cc.number(raw) if not isinstance(raw, bool) else None
        if value and value > 0:
            closes.add(value)
    if len(closes) > 1:
        raise ValueError('ambiguous daily close')
    return next(iter(closes), None)


def download(expected, day, key):
    import requests
    start = midnight_ms(day)
    prices = {}
    for symbol in expected:
        response = requests.get(API, headers={'X-api-key': key}, timeout=(4, 8),
                                allow_redirects=False, params={
                                    'thscode': symbol, 'time_period': 'day_1',
                                    'start': start, 'end': start + 86400000 - 1})
        if response.status_code != 200:
            raise ValueError('HTTP error')
        value = decode(response.json(), symbol, start)
        if value is not None:
            prices[symbol] = value
    return prices


def apply(books, day):
    mode = os.getenv('HITHINK_MODE', '').strip().lower()
    if mode not in ('verify', 'fallback'):
        return dict(status='off', updatedAt=None, note=LABEL+' 未启用')
    key = os.getenv('HITHINK_FINANCE_API_KEY', '').strip()
    if not key:
        return dict(status='missing', updatedAt=None, note=LABEL+' 未配置接口密钥')
    expected = ifind.symbols(books)
    try:
        prices = download(expected, day, key)
    except Exception:
        # Discard the entire batch on authorization, network or schema errors.
        return dict(status='error', updatedAt=None, note=LABEL+' 请求或响应校验失败，请核对权限、额度和网络')
    return ifind.reconcile(books, day, expected, prices, mode, LABEL)
