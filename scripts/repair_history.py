"""Repair the newest missing SHFE dates first and respect source availability."""
import time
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
    added=errors=0
    for day in sorted(missing,reverse=True):
        try:
            bars=cc.fetch_shfe(day)
        except Exception as exc:
            print(day,str(exc)[:110])
            errors+=1
            if errors>=3 or getattr(getattr(exc,'response',None),'status_code',None) in (403,429):
                print('::warning::Exchange unavailable. Retry remaining dates next week.')
                break
            time.sleep(3)
            continue
        errors=0
        for k in missing[day]:
            if k in bars:
                rows[k,day]=bars[k]
                added+=1
        time.sleep(0.65)
    print('SHFE recovered',added)
    if added:
        cc.write_files(rows)


if __name__=='__main__':
    main()
