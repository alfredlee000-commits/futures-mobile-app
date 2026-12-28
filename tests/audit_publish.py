"""Independent reconciliation of the published snapshot with archived fixed daily closes."""
import csv
import datetime as dt
import json
import math
import sys
from collections import defaultdict
from pathlib import Path


def check(data,paths):
    lab=data['lab']
    cutoff=data['meta']['cutoffs']['market']
    assert lab['date']==cutoff and lab['basis']=='fixed-close-v1'
    archive=defaultdict(dict)
    for path in Path('data/closes').glob('20??.csv'):
        for x in csv.DictReader(path.open(encoding='utf-8-sig')):
            archive[x['contract']][x['date']]=x
    verified=0
    for row in data['ratios']:
        a,b=row['key'].split('/')
        for mm,m in lab['months'].items():
            item=row[mm]
            ym=m['ym']
            assert item['contractYm']==ym and item['priceField']=='close'
            if item['status']!='live':
                assert not m['pairs'][row['key']]['valid']
                continue
            assert item['history'][-1]['d']==cutoff
            assert m['bars'][a]['close']/m['bars'][b]['close']==item['latest']
            q=m['pairs'][row['key']]['q']
            if q is None:
                assert m['band'] is None
                continue
            lo,hi=map(int,m['band'].split('–'))
            values=[]
            used=[]
            for year in range(int(ym[:2])-10,int(ym[:2])):
                suffix=f'{year:02}'+ym[2:]
                first=dt.date(2000+year,int(ym[2:]),1)
                x,y=archive[a+suffix],archive[b+suffix]
                local=[]
                for date in x.keys() & y.keys():
                    diff=(first-dt.date.fromisoformat(date)).days
                    if max(1,lo)<=diff<=hi and min(float(z[date]['volume'] or 0) for z in (x,y))>=100:
                        local.append(float(x[date]['close'])/float(y[date]['close']))
                if local:
                    used.append(suffix)
                    values+=local
            assert q['n']==len(values) and q['contracts']==used,(row['key'],ym,q['contracts'],used)
            if len(used)>=3 and len(values)>=30:
                values.sort()
                for p in [1,5,10,25,50,75,90,95,99]:
                    index=(len(values)-1)*p/100
                    i=int(index)
                    expected=values[i]+(index-i)*(values[math.ceil(index)]-values[i])
                    assert math.isclose(expected,q[f'p{p}'],rel_tol=1e-12)
                assert math.isclose(q['rank'],100*sum(t<=item['latest'] for t in values)/len(values))
            else:
                assert 'p50' not in q
            verified+=1
    seen=set()
    for x in paths:
        k=(x['pair'],x['ym'],x['band'],x['side'])
        assert k not in seen
        seen.add(k)
        a,b=[archive[code+x['ym']] for code in x['pair'].split('/')]
        i,j=x['entry'],x['exit']
        assert x['signal']<i<j<'20'+x['ym'][:2]+'-'+x['ym'][2:]+'-01'
        assert not x['publication'] or x['publication']<x['signal']
        sign=1 if x['side']=='low' else -1
        ret=lambda z:float(z[j]['close'])/float(z[i]['close'])
        assert math.isclose(5000*sign*(ret(a)-ret(b)),float(x['gross']),abs_tol=1e-9)
        if x['result']=='hit':
            assert sign*(float(a[j]['close'])/float(b[j]['close'])-float(x['target']))>=0
    assert len(seen)==lab['events']
    print('Verified',verified,'cohorts and',len(seen),'event outcomes at',cutoff)


if __name__=='__main__':
    snapshot=sys.argv[1] if len(sys.argv)>1 else 'public/data/latest.json'
    with open('public/data/paths.csv') as f:
        check(json.load(open(snapshot)),csv.DictReader(f))
