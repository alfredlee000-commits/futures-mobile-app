"""Fixed-delivery, close-only research. No continuous series, imputation or rolling exits."""
import csv
import datetime as dt
import json
import math
import statistics as st
from collections import defaultdict
from pathlib import Path
if __package__:
    from . import contract_closes as cc, collect_closes as archive
else:
    import contract_closes as cc, collect_closes as archive

ROOT = Path(__file__).resolve().parents[1]
BANDS = [(0,30),(31,60),(61,90),(91,120),(121,180),(181,270)]
H = (5,10,20,40,60)
P = (1,5,10,25,50,75,90,95,99)
date = dt.date.fromisoformat


def delivery(ym):
    return dt.date(2000+int(ym[:2]), int(ym[2:]), 1)


def band(t):
    return next((f'{a}–{b}' for a,b in BANDS if a<=t<=b), None)


def read_books(end):
    books = defaultdict(lambda: {c:{} for c in cc.CODES})
    for (symbol,d),r in archive.read_files().items():
        if d<=end:
            books[symbol[-4:]][symbol[:-4]][d] = {k:cc.number(r[k]) for k in ('close','volume','oi')}
    return books


def reference(pool,ym,v=None):
    # Only already expired deliveries of the same month, within 10 delivery years.
    cohort = {k:s for k,s in pool.items() if s and k[2:]==ym[2:] and 0<int(ym[:2])-int(k[:2])<=10}
    vals = sorted(x for s in cohort.values() for x in s)
    out = dict(n=len(vals),contracts=sorted(cohort))
    if len(cohort)<3 or len(vals)<30:
        return out
    q = st.quantiles(vals,n=100,method='inclusive')
    out.update({'p'+str(i):q[i-1] for i in P})
    logs = list(map(math.log,vals))
    out['sd'] = st.stdev(logs)
    if v is not None:
        out['rank'] = 100*sum(x<=v for x in vals)/len(vals)
        if out['sd']>0:
            out['z'] = (math.log(v)-st.mean(logs))/out['sd']
    return out


def liquid(bar):
    return (bar['volume'] or 0)>=100


def risk(xs,ys):
    a,b = st.stdev(xs),st.stdev(ys)
    if not a or not b:
        return None
    return dict(a=a,b=b,cov=st.covariance(xs,ys),rho=st.correlation(xs,ys))


def moves(book,days,symbol):
    bars = book[symbol]
    if any(d not in bars or (bars[d]['volume'] or 0)<=0 for d in days):
        return None
    return [math.log(bars[y]['close']/bars[x]['close']) for x,y in zip(days,days[1:])]


def dynamics(book,calendar,n):
    days = calendar[-n-1:]
    if len(days)!=n+1:
        return {},[]
    returns = {s:moves(book,days,s) for s in cc.CODES}
    pairs,ratios = {},{}
    for key in cc.PAIRS:
        a,b = [returns[k] for k in key.split('/')]
        if a and b:
            pairs[key] = risk(a,b)
            ratios[key] = [u-v for u,v in zip(a,b)]
    def corr(i,j):
        if i in ratios and j in ratios:
            return (risk(ratios[i],ratios[j]) or {}).get('rho')
    return pairs,[[corr(i,j) for j in cc.PAIRS] for i in cc.PAIRS]


def identities(values):
    errors = []
    for left,right in [('RB/JM','J/JM'),('RB/I','J/I')]:
        if any(values.get(k) is None for k in (left,'RB/J',right)):
            errors.append(None)
        else:
            err = abs(values[left]-values['RB/J']*values[right])
            if err>1e-10:
                raise ValueError('inconsistent close identities')
            errors.append(err)
    return errors


def study(seq,i,q,side):
    # First extreme in a band. Enter at next close, no re-entry if already reverted.
    sign = 1 if side=='low' else -1
    target = q['p50']
    if i+2>=len(seq) or not seq[i+1] or not seq[i+2]:
        return None
    entry = seq[i+1]
    if sign*(target-entry['v'])<=0:
        return None
    path=[]
    for x in seq[i+2:]:
        if not x:
            break
        path.append(x)
    def bp(x):
        return 5000*sign*(x['a']/entry['a']-x['b']/entry['b'])
    row = dict(signal=seq[i]['d'],entry=entry['d'],side=side,target=target,
               **{'b'+str(n):bp(path[n-1]) if len(path)>=n else None for n in H})
    adverse = False
    mae = 0
    for j,x in enumerate(path,1):
        mae = min(mae,bp(x))
        if sign*math.log(x['v']/entry['v'])<=-q['sd']:
            adverse = True
        hit = sign*(x['v']-target)>=0
        if hit or j==60 or j==len(path):
            outcome = 'hit' if hit else 'timeout' if j==60 or i+2+j==len(seq) else 'gap'
            return dict(row,exit=x['d'],sessions=j,mae=mae,adverse=adverse,
                        gross=bp(x),result=outcome)


def paths(books,calendar):
    pools = defaultdict(lambda:defaultdict(list))
    events = []
    counts=defaultdict(int)
    for ym,book in sorted(books.items()):
        first = delivery(ym)
        days = [d for d in calendar if 1<=(first-date(d)).days<=270]
        for pair in cc.PAIRS:
            a,b=pair.split('/')
            seq=[]
            for d in days:
                x,y=book[a].get(d),book[b].get(d)
                if not x or not y or not liquid(x) or not liquid(y):
                    seq.append(None)
                    continue
                v=x['close']/y['close']
                label=band((first-date(d)).days)
                pools[pair,label][ym].append(v)
                seq.append(dict(d=d,a=x['close'],b=y['close'],v=v,band=label))
            if first>date(calendar[-1]):
                continue
            seen=set()
            # Freeze references before the start of this delivery's observation period.
            thresholds={k:reference(pools[pair,k],ym) for k in {x['band'] for x in seq if x}}
            for i,x in enumerate(seq):
                if not x:
                    continue
                label=x['band']
                q=thresholds[label]
                if not q.get('sd'):
                    continue
                side='low' if x['v']<=q['p10'] else 'high' if x['v']>=q['p90'] else None
                if not side or (label,side) in seen:
                    continue
                seen.add((label,side))
                counts['signals']+=1
                row=study(seq,i,q,side)
                if row:
                    events.append(dict(pair=pair,ym=ym,band=label,**row))
    return pools,events,counts


def industry(books,market,months):
    with (ROOT/'data/industry.csv').open(encoding='utf-8-sig') as f:
        rows=list(csv.DictReader(f))
    latest={}
    for r in sorted(rows,key=lambda x:(x['published'],x['date'])):
        if not date(r['date'])<=date(r['published'])<=date(market) or not r['source'].startswith('https://'):
            continue
        value=cc.number(r['value'])
        if value is None:
            continue
        item={**r,'value':value,'age':(date(market)-date(r['date'])).days}
        if r['key'] in ('spotJ','spotJM'):
            key=r['key'][4:]
            item['basis']={ym:value-books[ym][key][r['date']]['close'] for ym in months if r['date'] in books[ym][key]}
        latest[r['key']]=item
    return latest


def build(data,live,end):
    market=data['meta']['cutoffs']['market']
    books=read_books(market)
    for ym,book in live.items():
        for k,series in book.items():
            books[ym][k].update(series)
    calendar=sorted({d for book in books.values() for series in book.values() for d in series} | {market})
    pools,events,counts=paths(books,calendar)
    check=archive.BASE/'crosscheck.json'
    lab=dict(date=market,end=end,basis=cc.BASIS,months={},events=len(events),signals=counts['signals'],
             gaps=sum(x['result']=='gap' for x in events),coverage={},industry=industry(books,market,live),
             comparison=json.loads(check.read_text()) if check.exists() else {})
    for ym,book in sorted(books.items()):
        if ym<'1601':
            continue
        joint=set.intersection(*(set(s) for s in book.values()))
        # Observed trading calendar, not an official holiday calendar.
        start=delivery(ym)-dt.timedelta(days=270)
        expected={x for x in calendar if start<=date(x)<delivery(ym)}
        missing=sorted(expected-joint)
        lab['coverage'][ym]=[min(joint,default=None),max(joint,default=None),len(joint),len(missing)]
        if missing:
            lab.setdefault('holes',{})[ym]=missing
    lab['missing']=[ym for y in range(2016,int(market[:4])+2) for mm in cc.MONTHS
                    if (ym:=str(y)[2:]+mm) and delivery(ym)<=date(market)
                    and not lab['coverage'].get(ym,[None,None,0])[2]]
    for ym,book in live.items():
        mm='m'+ym[2:]
        days=(delivery(ym)-date(market)).days
        label=band(days)
        bars={s:b.get(market) for s,b in book.items()}
        values={r['key']:r[mm]['latest'] for r in data['ratios']}
        m=lab['months'][mm]=dict(ym=ym,t=days,band=label,bars=bars,pairs={},errors=identities(values))
        for pair,v in values.items():
            a,b=pair.split('/')
            ok=all(bars[k] and liquid(bars[k]) and (bars[k]['oi'] or 0)>0 for k in (a,b))
            q=reference(pools[pair,label],ym,v) if label else None
            valid=bool(ok and days>0 and market==end and q and q.get('sd'))
            m['pairs'][pair]=dict(q=q,liquid=ok,valid=valid)
        for n in (20,60):
            stats,corr=dynamics(book,calendar,n)
            m['corr'+str(n)]=corr
            for pair,s in stats.items():
                m['pairs'][pair]['r'+str(n)]=s
    return lab,events


def save_events(rows):
    if not rows:
        raise ValueError('empty event archive')
    with (ROOT/'public/data/paths.csv').open('w',encoding='utf-8',newline='') as f:
        w=csv.DictWriter(f,fieldnames=list(rows[0]),lineterminator='\n')
        w.writeheader()
        w.writerows(rows)


def summarize(rows):
    usable=[x for x in rows if x['result']!='gap']
    years=len({x['ym'] for x in usable})
    out=dict(n=len(usable),years=years,gaps=len(rows)-len(usable))
    if years<3:
        return out
    hit=[x['sessions'] for x in usable if x['result']=='hit']
    out.update(hit=len(hit),adverse=sum(x['adverse'] for x in usable),
               median=st.median(hit) if hit else None,mae=min(x['mae'] for x in usable),
               gross=st.mean(x['gross'] for x in usable),horizons=[])
    for n in H:
        obs=[x for x in rows if x['b'+str(n)] is not None]
        out['horizons'].append([n,len(obs),st.mean(x['b'+str(n)] for x in obs)
                                if len({x['ym'] for x in obs})>=3 else None])
    return out


def condition(latest,asof):
    # Inputs share a consistent 230-coker sample. No score if releases are too old.
    keys=('profit','util','coke','coal','hot','mills')
    missing=[k for k in keys if k not in latest or latest[k]['published']>=asof or
             latest[k]['age']>10 or (k!='profit' and cc.number(latest[k]['change']) is None)]
    if missing:
        return dict(missing=missing)
    if len({latest[k]['date'] for k in keys})!=1:
        return dict(missing=['same_week'])
    v={k:cc.number(latest[k]['change']) for k in keys}
    return dict(missing=[],loss=latest['profit']['value']<0,cut=v['util']<0,
                draw=v['coke']<0,coalBuild=v['coal']>0,demand=v['hot']>0 and v['mills']>0)


def add_summaries(lab,events):
    lab['condition']=condition(lab['industry'],lab['date'])
    with (ROOT/'data/industry.csv').open(encoding='utf-8-sig') as f:
        profits=sorted((r for r in csv.DictReader(f) if r['key']=='profit' and r['source'].startswith('https://')
                        and r['date']<=r['published'] and cc.number(r['value']) is not None),key=lambda r:r['published'])
    with (ROOT/'data/industry.csv').open(encoding='utf-8-sig') as f:
        records=sorted((r for r in csv.DictReader(f) if r['source'].startswith('https://') and
                        r['date']<=r['published'] and cc.number(r['value']) is not None),
                       key=lambda x:(x['published'],x['date']))
    for row in events:
        snap={r['key']:{**r,'age':(date(row['signal'])-date(r['date'])).days,'value':float(r['value'])}
              for r in records if row['pair']=='J/JM' and r['published']<row['signal']}
        cond=condition(snap,row['signal'])
        row['match']=None if cond['missing'] or lab['condition']['missing'] else cond==lab['condition']
        found=next((p for p in reversed(profits) if row['pair']=='J/JM' and p['published']<row['signal']
                    and (date(row['signal'])-date(p['date'])).days<=10),None)
        row.update(profit=float(found['value']) if found else None,publication=found['published'] if found else None)
    for m in lab['months'].values():
        for pair,p in m['pairs'].items():
            for side in ('low','high'):
                cohort=[x for x in events if x['pair']==pair and x['ym'][2:]==m['ym'][2:] and
                        x['side']==side and 0<int(m['ym'][:2])-int(x['ym'][:2])<=10]
                local=[x for x in cohort if x['band']==m['band']]
                p[side]=dict(stage=summarize(local),all=summarize(cohort))
                if pair=='J/JM':
                    p[side]['match']=summarize([x for x in local if x['match']])
                    p[side]['loss']=summarize([x for x in local if x['profit'] is not None and x['profit']<0])
    return lab
