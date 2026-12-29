"""Dated observations for the nine-step research notebook. No inferred releases."""
import datetime as dt
import re
from html.parser import HTMLParser
from urllib.parse import urljoin, urlparse

# Each steel row is production, closing inventory, inventory change (10k tonnes).
BASE = {
    'steel': {
        'day':'2026-12-24','published':'2026-12-24',
        'values':{'五大材':[797.44,1276.53,-9.47],'螺纹':[170.26,448.02,1.54],'热卷':[312.96,372.06,-7.38]},
        'links':{'钢联产量及库存':'https://kucun.mysteel.com/a/26122413/C90FBE3B3637C84B.html',
                 '螺纹厂库与社库':'https://www.cnfin.com/dz-lb/detail/20261224/4513321_1.html',
                 '热卷周度表需':'https://stock.finance.sina.com.cn/stock/go.php/vReport_Show/kind/11/rptid/851822927487/index.phtml'}
    },
    'estate': {
        'day':'2026-11-30','published':'2026-12-15',
        'values':{'房屋新开工面积':[40125,-24.8],'房屋竣工面积':[28475,-27.7],
                  '新建商品房销售面积':[66377,-14.6],'房地产开发投资':[60761,-22.1]},
        'links':{'国家统计局':'https://www.stats.gov.cn/sj/zxfb/202612/t20261215_1966081.html'}
    },
    'land': {
        'day':'2026-11-30','published':'2026-12-18',
        'values':{'国有土地使用权出让收入':[22557,-22.5]},
        'links':{'财政部':'https://gks.mof.gov.cn/tongjishuju/202612/t20261218_4006919.htm'}
    }
}
INDEX = {
    'steel':('https://kucun.mysteel.com/', '钢材产量库存速递'),
    'estate':('https://www.stats.gov.cn/sj/zxfb/', '全国房地产市场基本情况'),
    'land':('https://gks.mof.gov.cn/tongjishuju/', '财政收支情况')
}
date = dt.date.fromisoformat


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links=[]
        self.href=None

    def handle_starttag(self,tag,attrs):
        if tag=='a':
            self.href=dict(attrs).get('href')
            self.title=dict(attrs).get('title') or ''

    def handle_data(self,data):
        if self.href:
            self.title+=data

    def handle_endtag(self,tag):
        if tag=='a' and self.href:
            self.links.append((self.href,self.title))
            self.href=None


def parse(key,url,html,previous,market):
    """Only accept exact dated series. Keep the last verified row on layout changes."""
    text=re.sub(r'\s+|&nbsp;','',re.sub('<[^>]*>','',html))
    if key=='steel':
        stamp=re.search(r'钢材产量库存速递[（(](20\d\d)年(\d{1,2})月(\d{1,2})日',text)
        if not stamp:
            return
        day=dt.date(*map(int,stamp.groups()))
        if (day-date(previous['day'])).days!=7:
            return
        published=dt.datetime.strptime(url.split('/a/')[1][:6],'%y%m%d').date()
        values={}
        for label,mark in [('五大材','钢材总'),('螺纹','螺纹钢'),('热卷','热轧板卷')]:
            found=re.search(mark+r'产量(\d+\.\d+)万吨[^。]{0,35}?总库存(\d+\.\d+)万吨',text)
            if not found:
                return
            output,stock=map(float,found.groups())
            delta=round(stock-previous['values'][label][1],2)
            if min(output,stock,output-delta)<=0 or abs(delta)>output:
                return
            values[label]=[output,stock,delta]
        links={'钢联本周':url,'钢联上周':next(iter(previous['links'].values()))}
    else:
        stamp=re.search(r'(20\d\d)年1[—–\-至](\d{1,2})月',text)
        pub=re.search(r'/t(20\d{6})_',url)
        if not stamp or not pub:
            return
        year,month=map(int,stamp.groups())
        if not 2<=month<=12:
            return
        day=dt.date(year+int(month==12),month%12+1,1)-dt.timedelta(days=1)
        published=dt.datetime.strptime(pub[1],'%Y%m%d').date()
        values={}
        for label in BASE[key]['values']:
            unit='万平方米' if '面积' in label else '亿元'
            found=re.search(label+r'(\d+)'+unit+r'，(?:同比)?(增长|下降)(\d+(?:\.\d+)?)%',text)
            if not found:
                return
            values[label]=[int(found[1]),float(found[3])*(-1 if found[2]=='下降' else 1)]
        links={next(iter(BASE[key]['links'])):url}
    if date(previous['day'])<day<=published<=date(market):
        return dict(day=day.isoformat(),published=published.isoformat(),values=values,links=links)


def refresh(key,previous,market):
    import requests
    base,keyword=INDEX[key]
    def get(url):
        r=requests.get(url,timeout=(4,6))
        r.raise_for_status()
        return r.content.decode('utf-8',errors='replace')
    page=Links()
    page.feed(get(base))
    for path,title in page.links:
        url=urljoin(base,path)
        if keyword not in title or urlparse(url).hostname!=urlparse(base).hostname or not url.startswith('https://'):
            continue
        if url in previous['links'].values():
            break
        return parse(key,url,get(url),previous,market)


def inputs(cache,market,online=False):
    out={}
    for key,base in BASE.items():
        rows=[r for r in (base,cache.get(key)) if r and r['published']<=market]
        if not rows:
            continue
        row=max(rows,key=lambda x:x['day'])
        if online and (date(market)-date(row['day'])).days >= (7 if key=='steel' else 32):
            try:
                row=refresh(key,row,market) or row
            except Exception as exc:
                print('[WARN] retain dated source',key,str(exc)[:90])
        out[key]=row
    return out
