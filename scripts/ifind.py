"""Optional iFinD HTTP daily-close check. No credentials or raw responses are persisted."""
import datetime as dt
import os
import re

if __package__:
    from . import contract_closes as cc
else:
    import contract_closes as cc

API = 'https://quantapi.51ifind.com/api/v1/'


def symbols(books):
    names = {}
    for ym in books:
        if not re.fullmatch(r'\d{2}(01|05|09)', ym):
            raise ValueError('invalid delivery')
        for code in cc.CODES:
            suffix = 'SHF' if code == 'RB' else 'DCE'
            names[f'{code}{ym}.{suffix}'] = ym, code
    return names


def decode(result, expected, day):
    """Accept only explicitly dated, unambiguous closes of the requested contracts."""
    if str(result.get('errorcode')) != '0':
        raise ValueError('provider error')
    prices = {}
    for row in result.get('tables') or []:
        name = str(row.get('thscode','')).strip().upper()
        if name not in expected:
            continue
        days = row.get('time',result.get('time'))
        closes = (row.get('table') or {}).get('close')
        if not isinstance(days,list) or not isinstance(closes,list) or len(days)!=len(closes):
            continue
        for stamp,raw in zip(days,closes):
            if str(stamp) not in (day,day.replace('-','')) or isinstance(raw,bool):
                continue
            value=cc.number(raw)
            if not value or value<=0:
                continue
            if prices.setdefault(name,value)!=value:
                raise ValueError('ambiguous daily close')
    return prices


def download(expected, day, refresh):
    import requests
    dt.date.fromisoformat(day)
    def request(path, headers, **kwargs):
        r=requests.post(API+path, headers={'Content-Type':'application/json',**headers},
                        timeout=(5,15),allow_redirects=False,**kwargs)
        if r.status_code!=200:
            raise ValueError('HTTP error')
        return r.json()
    auth=request('get_access_token',{'refresh_token':refresh})
    access=auth['data']['access_token']
    if not isinstance(access,str) or not access:
        raise ValueError('invalid token response')
    result=request('cmd_history_quotation',{'access_token':access,'ifindlang':'cn'},json={
        'codes':','.join(expected),'indicators':'close','startdate':day,'enddate':day,
        'functionpara':{'Interval':'D','Fill':'Omit','CPS':'1'}})
    return decode(result,expected,day)


def apply(books,day):
    mode=os.getenv('IFIND_MODE','').strip().lower()
    refresh=os.getenv('IFIND_REFRESH_TOKEN','').strip()
    report=dict(status='off',updatedAt=None,note='同花顺 iFinD 未启用')
    if mode not in ('verify','fallback'):
        return report
    if not refresh:
        return dict(report,status='missing',note='同花顺 iFinD 未配置接口凭据')
    expected=symbols(books)
    try:
        prices=download(expected,day,refresh)
    except Exception:
        # Avoid logging headers, raw response text or exceptions from the HTTP client.
        return dict(report,status='error',note='同花顺 iFinD 请求失败，请核对授权、额度和网络')
    return reconcile(books,day,expected,prices,mode,'同花顺 iFinD')


def reconcile(books,day,expected,prices,mode,source):
    matched=0
    conflicts=[]
    added=[]
    for name,value in prices.items():
        ym,code=expected[name]
        series=books[ym][code]
        if day in series:
            if series[day]['close']==value:
                matched+=1
            else:
                conflicts.append(code+ym)
        elif mode=='fallback':
            # No open interest / volume substitution. Risk checks remain disabled on these legs.
            series[day]=dict(close=value,volume=None,oi=None)
            added.append(code+ym)
    label='核验' if mode=='verify' else '核验与补缺'
    note=f'{source} {label} · 有效 {len(prices)}/{len(expected)} · 相同 {matched} · 补缺 {len(added)}'
    if conflicts:
        note+=' · 冲突保留原来源 '+','.join(conflicts)
    return dict(status='verified' if matched==len(expected) else 'partial',
                updatedAt=day if prices else None,note=note,added=added,conflicts=conflicts)
