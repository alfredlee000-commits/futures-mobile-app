"""Read only dated, publicly visible weekly survey snippets. Never infer a missing field."""
import csv
import datetime as dt
import html
import re
from pathlib import Path

FILE=Path(__file__).resolve().parents[1]/'data/industry.csv'
PAGES=['https://www.mysteel.com/hot/698373.html','https://m.mysteel.com/hot/1013731.html',
       'https://m.mysteel.com/hot/32258.html']
PAT=r'(\d+(?:\.\d+)?)'
SCOPE={
    '230家独立焦企': [('util','产能利用率','%'),('coke','焦炭库存','万吨'),('coal','炼焦煤总库存','万吨')],
    '独立焦企全样本': [('cokeAll','焦炭库存','万吨'),('coalAll','炼焦煤总库存','万吨')],
    '247家钢厂样本': [('millJ','焦炭库存','万吨'),('millJM','炼焦煤库存','万吨')],
}


def parse(text,end):
    text=re.sub(r'\s+','',html.unescape(re.sub('<[^>]*>','',text)))
    for block in re.split('独立焦企生产情况调查统计',text)[1:]:
        stamp=re.match(r'[（(](20\d{6})[）)]',block)
        if not stamp:
            continue
        day=dt.datetime.strptime(stamp[1],'%Y%m%d').date()
        if not 0<=(end-day).days<=10:
            continue
        for scope,keys in SCOPE.items():
            group=re.search(scope+r'(?:样本)?[：:]([^。]{1,200})',block[:820])
            if not group:
                continue
            values={}
            for key,name,unit in keys:
                m=re.search(name+'为?'+PAT+unit+'[，,](增|减)'+PAT+unit,group[1])
                if m and float(m[1])>0 and (unit!='%' or float(m[1])<=100):
                    values[key]=(m[1],('-' if m[2]=='减' else '')+m[3])
            if len(values)==len(keys):
                yield day.isoformat(),values


def refresh():
    import requests
    today=dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).date()
    with FILE.open() as f:
        rows=list(csv.DictReader(f))
    templates={r['key']:r for r in rows}
    old={(r['date'],r['key']) for r in rows}
    proposals={}
    for url in PAGES:
        try:
            response=requests.get(url,timeout=10)
            response.raise_for_status()
            for day,values in parse(response.content.decode('utf8',errors='replace'),today):
                for k,v in values.items():
                    proposals.setdefault((day,k),{})[v]=url
        except (requests.RequestException,ValueError) as exc:
            print('weekly source unavailable',url,str(exc)[:100])
    with FILE.open('a',newline='') as f:
        writer=csv.DictWriter(f,fieldnames=rows[0].keys(),lineterminator='\n')
        for (day,k),options in sorted(proposals.items()):
            if (day,k) in old or len(options)!=1:
                continue
            (v,c),src=next(iter(options.items()))
            # Use first verified availability, never backdate an inferred publication.
            writer.writerow(dict(templates[k],date=day,published=today.isoformat(),value=v,change=c,source=src))
            print('verified weekly row',day,k)
    if not proposals:
        print('::warning::No matching public weekly survey. Retaining dated observations.')


if __name__=='__main__':
    refresh()
