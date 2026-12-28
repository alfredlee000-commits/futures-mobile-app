"""Retry missing SHFE daily records where the DCE legs traded in the study window."""
from concurrent.futures import ThreadPoolExecutor
import json
if __package__:
    from . import collect_closes as cc, research
else:
    import collect_closes as cc, research


def main():
    rows=cc.read_files()
    missing={}
    for c,d in rows:
        if not c.startswith('J') or len(c)!=5 or c[-4:]<'1601':
            continue
        ym=c[-4:]
        t=(research.delivery(ym)-research.date(d)).days
        if 1<=t<=270 and ('RB'+ym,d) not in rows:
            missing.setdefault(d,set()).add('RB'+ym)
    print('SHFE retry',len(missing),'days')
    def fetch(day):
        try:
            return cc.fetch_shfe(day)
        except Exception as e:
            print(day,str(e)[:110])
            return {}
    added=0
    with ThreadPoolExecutor(max_workers=3) as pool:
        days=sorted(missing)
        for day,bars in zip(days,pool.map(fetch,days)):
            for k in missing[day]:
                if k in bars:
                    rows[k,day]=bars[k]
                    added+=1
    print('SHFE recovered',added)
    if added:
        cc.write_files(rows)


if __name__=='__main__':
    main()
