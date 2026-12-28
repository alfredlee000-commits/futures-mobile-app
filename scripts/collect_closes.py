"""Supplement archived DCE/SHFE closes with public daily files and Sina fixed symbols."""
import csv
import io
import json
import re
import datetime as dt
import zipfile
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
if __package__:
    from . import contract_closes as cc
else:
    import contract_closes as cc

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT/'data/closes'
FIELDS = ('date','contract','close','volume','oi','source')
DCE = 'https://www.dce.com.cn/dalianshangpin/resource/cms/'
SHFE = 'https://www.shfe.com.cn/data/tradedata/future/dailydata/kx{day}.dat'
SINA = 'AKShare futures_zh_daily_sina(symbol={contract})'


def read_files(base=BASE):
    out = {}
    for path in sorted(base.glob('20??.csv')):
        with path.open(encoding='utf-8-sig') as f:
            for row in csv.DictReader(f):
                key = row['contract'],row['date']
                if key in out or not re.fullmatch(r'(?:J|JM|I|RB)\d{2}(?:01|05|09)',key[0]):
                    raise ValueError(key)
                if dt.date.fromisoformat(key[1]).weekday()>=5 or (cc.number(row['close']) or 0)<=0:
                    raise ValueError(key)
                out[key] = row
    return out


def write_files(rows,base=BASE):
    for y in sorted({k[0][-4:-2] for k in rows}):
        with (base/f'20{y}.csv').open('w',encoding='utf8',newline='') as f:
            w=csv.DictWriter(f,fieldnames=FIELDS,lineterminator='\n')
            w.writeheader()
            w.writerows(rows[k] for k in sorted(rows) if k[0][-4:-2]==y)


def dce_zip(raw,code,year):
    import pandas as pd
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        name=next(n for n in z.namelist() if n.lower().endswith('.csv'))
        if z.getinfo(name).file_size>12000000:
            raise ValueError('oversize')
        buf=z.read(name)
    try:
        text=buf.decode('gb18030')
    except UnicodeError:
        text=buf.decode('utf-8-sig')
    df=pd.read_csv(io.StringIO(text),dtype=str)
    df.columns=[x.strip() for x in df.columns]
    for rec in df.to_dict('records'):
        symbol=rec.get('合约',rec.get('合约名称','')).strip().upper()
        if not re.fullmatch(code+r'1[67](?:01|05|09)',symbol):
            continue
        d=pd.to_datetime(rec['日期']).date()
        if d.year!=year or (cc.number(rec['收盘价']) or 0)<=0:
            continue
        yield dict(zip(FIELDS,[d.isoformat(),symbol,rec['收盘价'],rec['成交量'],rec['持仓量'],f'DCE{year}{code}']))


def fetch_shfe(day):
    import requests
    r=requests.get(SHFE.format(day=day.replace('-','')),timeout=12)
    r.raise_for_status()
    out={}
    for item in r.json()['o_curinstrument']:
        code=str(item['PRODUCTID']).split('_')[0].strip().upper()
        ym=str(item['DELIVERYMONTH']).strip()
        px=cc.number(item['CLOSEPRICE'])
        if code=='RB' and re.fullmatch(r'\d\d(01|05|09)',ym) and px and px>0:
            out[code+ym]=dict(zip(FIELDS,[day,code+ym,px,item.get('VOLUME'),item.get('OPENINTEREST'),'SHFE']))
    return out


def backfill(rows,sources):
    import requests
    def annual(job):
        year,code=job
        key=f'DCE{year}{code}'
        path=('2016/06/2015' if year==2015 else '2017/04/')+code.lower()+'.zip'
        for base in (DCE.replace('https:', 'http:'),DCE):
            url=base+path
            try:
                res=requests.get(url,timeout=8)
                res.raise_for_status()
                bars=list(dce_zip(res.content,code,year))
                if not bars:
                    raise ValueError('no matching contracts')
                return key,url,bars
            except Exception as e:
                print('missing',key,str(e)[-110:])
        return key,None,[]
    with ThreadPoolExecutor(max_workers=3) as pool:
        for key,url,bars in pool.map(annual,[(2015,'J'),(2015,'JM'),(2015,'I'),(2016,'I')]):
            if bars:
                sources[key]=url
                print(key,len(bars))
                for row in bars:
                    rows.setdefault((row['contract'],row['date']),row)
    days=sorted({d for c,d in rows if d<'2016-09-01' and d>='2015-09-01' and (c.endswith(('1601','1605','1609','1701','1705')))
                 and ('RB'+c[-4:],d) not in rows})
    if not days:
        return
    def get(day):
        try:
            return fetch_shfe(day)
        except Exception as e:
            if day in days[:3]:
                print('SHFE',day,str(e)[:130])
            return {}
    with ThreadPoolExecutor(max_workers=3) as pool:
        for i, result in enumerate(pool.map(get,days[:6])):
            for c,row in result.items():
                rows.setdefault((c,row['date']),row)
        if not any(c.startswith('RB') and d in days[:6] for c,d in rows):
            return
        for result in pool.map(get,days[6:]):
            for c,row in result.items():
                rows.setdefault((c,row['date']),row)


def collect(ak, end, early=False):
    rows=read_files()
    sources=json.loads((BASE/'sources.json').read_text())
    sources.update(SHFE=SHFE,SINA=SINA)
    if early:
        backfill(rows,sources)
    jobs=[]
    for year in range(2019,int(end[:4])+2):
        for mm in cc.MONTHS:
            ym=str(year)[-2:]+mm
            if dt.date(year-1,int(mm),1).isoformat()>end:
                continue
            if year<int(end[:4]) and sum(c.endswith(ym) for c,d in rows)>850 and not early:
                continue
            jobs.append(ym)
    cross=Counter()
    differences=[]
    previous=BASE/'differences.csv'

    with ThreadPoolExecutor(max_workers=3) as pool:
        for ym,book in zip(jobs,pool.map(lambda ym:cc.fixed(ak,ym,end),jobs)):
            for k,series in book.items():
                for d,bar in series.items():
                    c=k+ym
                    if not dt.date(2000+int(ym[:2])-1,int(ym[2:]),1).isoformat()<=d<=f'20{ym[:2]}-{ym[2:]}-31':
                        continue
                    old=rows.get((c,d))
                    if old and old['source']!='SINA':
                        cross['overlap']+=1
                        if float(old['close'])!=bar['close']:
                            cross['different']+=1
                            differences.append(dict(contract=c,date=d,exchange=old['close'],sina=bar['close'],source=old['source'].split('+')[0]))
                        if old['oi'] in ('',None) and bar['oi'] is not None:
                            old['oi']=bar['oi']
                            old['source']=old['source'].split('+')[0]+'+SINA_OI'
                        continue
                    rows[c,d]=dict(zip(FIELDS,(d,c,bar['close'],bar['volume'],bar['oi'],'SINA')))
    print('rows',len(rows),'cross-check',cross)
    print('2016',Counter(c for c,d in rows if c[-4:-2]=='16'))
    write_files(rows)
    (BASE/'sources.json').write_text(json.dumps(sources,indent=1,ensure_ascii=False)+'\n')
    if early and cross['overlap']:
        with previous.open('w',newline='') as f:
            w=csv.DictWriter(f,fieldnames=['contract','date','exchange','sina','source'],lineterminator='\n')
            w.writeheader()
            w.writerows(differences)
        (BASE/'crosscheck.json').write_text(json.dumps({'through':end,**cross},indent=1)+'\n')


if __name__=='__main__':
    import sys
    import akshare as ak
    collect(ak,cc.completed_day(dt.datetime.now(cc.CST)),early='--backfill' in sys.argv)
