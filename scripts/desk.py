"""Turn one close-only snapshot into dated, inspectable working papers."""
from datetime import date
if __package__:
    from . import desk_inputs
else:
    import desk_inputs

REPO='https://github.com/alfredlee000-commits/futures-mobile-app/'
PRICE={'固定合约收盘及量仓':REPO+'blob/main/public/data/latest.json',
       '取数口径':REPO+'blob/main/scripts/contract_closes.py'}
ARCH={'历史收盘归档':REPO+'tree/main/data/closes'}
def age(day,market):
    return (date.fromisoformat(market)-date.fromisoformat(day)).days


def period(r):
    d=date.fromisoformat(r['day'])
    return f'{d.year}年1–{d.month}月累计'


def estate_data(data,inputs):
    if 'estate' not in inputs:
        return
    e=inputs['estate']
    kpis=[]
    for key in ['estate','land']:
        r=inputs.get(key)
        if not r:
            continue
        for label,(value,yoy) in r['values'].items():
            kpis.append(dict(name=label,value=f'{value:,}',yoy=yoy,unit='万平方米' if '面积' in label else '亿元',
                             source=next(iter(r['links']))+' '+period(r)))
    data['estate']=dict(period=period(e),updatedAt=e['day'],kpis=kpis)
    data['meta']['cutoffs']['estate']=e['day']
    data['meta']['sources']['estate_nbs']=dict(status='verified' if age(e['day'],data['lab']['date'])<=62 else 'stale',
                                               updatedAt=e['day'],note='国家统计局 '+period(e)+'，土地收入单列统计期')


def build(data,online=False):
    lab=data['lab']
    market=lab['date']
    assert market==data['meta']['cutoffs']['market'] and lab['basis']=='fixed-close-v1'
    inputs=desk_inputs.inputs(data.get('deskInputs',{}),market,online)
    data['deskInputs']=inputs
    estate_data(data,inputs)
    rows=[]
    def add(summary,lines,links,issues):
        rows.append(dict(id=f'{len(rows)+1:02}',summary=summary,lines=lines,sources=links,
                         issues=list(dict.fromkeys(issues))))

    def observation(key,links,issues,ttl=10):
        r=lab['industry'].get(key)
        if not r or not r['date']<=r['published']<=market:
            names=dict(cokeOutput='焦炭日产',coalOutput='精煤日产',hot='日均铁水',mills='盈利率',profit='焦化利润',
                       util='开工率',coke='焦炭库存',coal='焦煤库存',millJ='钢厂焦炭库存',millJM='钢厂焦煤库存',
                       spotJ='焦炭现货',spotJM='焦煤现货',trucks='口岸通关',freight='短盘运费')
            issues.append(names[key]+' 资料缺失')
            return
        links[r['name']]=r['source']
        if age(r['date'],market)>ttl:
            issues.append(r['name']+' 超过 '+str(ttl)+' 天未更新')
        return r

    def metric(r):
        change='，周变 '+format(float(r['change']),'+g')+(' 个百分点' if r['unit']=='%' else r['unit']) if r['change']!='' else ''
        return f"{r['date']} · {r['name']} {r['value']:g}{r['unit']}{change}"

    delay=[] if lab['end']==market else ['行情日与预期截止日不符，需核实休市或发布延迟']
    months=sorted(lab['months'].items(),key=lambda x:x[1]['ym'])
    # 01. Use only fixed contract bars. Never fall back to the main series.
    lines=[]
    issues=delay.copy()
    pairs=0
    for mm,m in months:
        available=[]
        for k,v in m['bars'].items():
            if not v:
                issues.append(k+m['ym']+' 缺收盘')
                continue
            available.append(f"{k} {v['close']:g}")
            if (v['volume'] or 0)<100 or not (v['oi'] or 0)>0:
                issues.append(k+m['ym']+' 成交不足 100 手或持仓无效')
        lines.append(m['ym']+' · '+'　'.join(available))
        pairs+=sum(r[mm]['status']=='live' for r in data['ratios'])
    for key,name in [('ifind','同花顺 iFinD'),('hithink','同花顺金融数据 API')]:
        provider=data['meta']['sources'].get(key,{})
        if provider.get('added'):
            issues.append(name+' 补收盘，量仓未补 · '+', '.join(provider['added']))
        if provider.get('conflicts'):
            issues.append(name+' 收盘价冲突，保留原来源，暂不判定 · '+', '.join(provider['conflicts']))
    add(f'{market} · {pairs}/15 组收盘比值可复核',lines+['单位为元/吨。默认经 AKShare 取新浪固定合约日线，历史优先用交易所归档。'],PRICE,issues)

    # 02. The four separate samples cannot be netted into a national balance.
    links,issues,lines={},[],[]
    steel=inputs.get('steel')
    if steel:
        links.update(steel['links'])
        if age(steel['day'],market)>10:
            issues.append('钢材周度数据超过 10 天未更新')
        for k,(output,stock,delta) in steel['values'].items():
            lines.append(f'{k} · 产量 {output:.2f}，表需 {output-delta:.2f}，库存 {stock:.2f}，周变 {delta:+.2f}')
        lines.append('单位为万吨。周表需按产量减库存周变计算，五大材含螺纹与热卷。')
    else:
        issues.append('钢材产量及库存待补')
    for key in ('cokeOutput','coalOutput'):
        r=observation(key,links,issues)
        if r:
            lines.append(metric(r))
    issues.append('双焦样本范围不同，缺统一口径的消费与净进口，暂不计算全国缺口')
    add('钢材周度平衡 · '+(steel['day'] if steel else '待补'),lines,links,issues)

    # 03. Basis is computed on the observed spot date, never carried to market day.
    links,issues,lines={},[],[]
    for k in ('coke','coal','millJ','millJM','spotJ','spotJM'):
        r=observation(k,links,issues,5 if k.startswith('spot') else 10)
        if not r:
            continue
        lines.append(metric(r))
        if k.startswith('spot'):
            for _,m in months:
                if m['ym'] not in r.get('basis',{}):
                    issues.append(k[4:]+m['ym']+' 缺报价日收盘')
            lines.append('参考基差 · '+'　'.join(f"{k[4:]}{ym} {v:+g}" for ym,v in r.get('basis',{}).items()))
    add('报价日现货减同日合约收盘',lines+['基差单位为元/吨，未调整质量、运费与交割地。'],{**PRICE,**links},issues)

    # 04. Sort by actual delivery year and month, including across a year boundary.
    lines,issues=[],delay.copy()
    for i,(mm,m) in enumerate(months):
        for _,n in months[i+1:]:
            spreads=[]
            for k,x in m['bars'].items():
                y=n['bars'][k]
                if x and y:
                    spreads.append(f"{k} {x['close']-y['close']:+g}")
                else:
                    issues.append(k+' 月差缺腿')
            lines.append(m['ym']+' − '+n['ym']+' · '+'　'.join(spreads))
    for mm,m in months:
        ratios=[]
        for r in data['ratios']:
            cell=r[mm]
            if cell['status']=='live':
                a,b=r['key'].split('/')
                assert cell['contractYm']==m['ym'] and cell['updatedAt']==market and cell['priceField']=='close'
                assert cell['latest']==m['bars'][a]['close']/m['bars'][b]['close']
                ratios.append(r['key']+' '+format(cell['latest'],'.5f'))
        lines.append(m['ym']+' · '+'　'.join(ratios))
    add('近月减远月，正值为近月升水',lines+['月差为元/吨。比值按同日、同交割年月收盘相除。低成交合约仅供观察。'],PRICE,issues)

    # 05. Spot survey and price proxies are separate.
    lines,links,issues=[],{},delay.copy()
    for k in ('profit','util'):
        r=observation(k,links,issues)
        if r:
            lines.append(metric(r))
    for _,m in months:
        b=m['bars']
        if not all(b.values()):
            issues.append(m['ym']+' 盘面利润缺腿')
            continue
        j,jm,rb,i=(b[k]['close'] for k in ('J','JM','RB','I'))
        lines.append(f"{m['ym']} · 焦炭减煤成本 {j-1.33*jm:+.2f}，螺纹模拟利润 {rb-(0.5*j+1.6*i)/0.9-900:+.2f} 元/吨")
    lines+=['焦炭减煤成本 = J − 1.33 × JM，未计加工费、副产品。','螺纹模拟利润 = RB − (0.5 × J + 1.6 × I) ÷ 0.9 − 900。系数为研究假设。']
    add('实地调查与盘面测算分列',lines,{**PRICE,**links},issues)

    # 06. Keep the publication calendar distinct from the observation period.
    lines,links,issues=[],{},[]
    for k in ('hot','mills','trucks','freight'):
        r=observation(k,links,issues)
        if r:
            lines.append(metric(r))
    for key in ('estate','land'):
        r=inputs.get(key)
        if not r:
            issues.append('房地产或土地统计待核验')
            continue
        links.update(r['links'])
        if age(r['day'],market)>62:
            issues.append(period(r)+' 月度数据待更新')
        lines.append(period(r)+' · '+r['published']+' 发布')
        for label,(v,pct) in r['values'].items():
            lines.append(f"{label} {v:,}"+('万平方米' if '面积' in label else '亿元')+f'，同比 {pct:+g}%')
    lines.append('土地出让收入与拿地面积口径不同。新开工与螺纹表需交叉验证，竣工作为后端需求参考。')
    add('铁水、钢厂盈利与终端用钢',lines,links,issues)

    # 07. Compare to prior highs/lows, excluding the observation itself.
    lines,issues=[],delay.copy()
    eligible=[]
    for mm,m in months:
        for r in data['ratios']:
            p=m['pairs'][r['key']]
            q=p['q']
            cell=r[mm]
            label=m['ym']+' '+r['key']
            if delay or not p['valid'] or not q or 'rank' not in q or cell['status']!='live':
                issues.append(m['ym']+' 部分品种未通过来源、量仓、期限或样本检查，不判定形态')
                continue
            x=cell['latest']
            prior=[v['v'] for v in cell['history'] if v['d']<market][-20:]
            if len(prior)==20:
                a,b=min(prior),max(prior)
                state='突破前高' if x>b else '跌破前低' if x<a else '区间内'
                line=f'前20条收盘区间 {a:.5f}–{b:.5f}，{state}'
            else:
                line='不足20条历史收盘'
                issues.append(label+' 短期区间不足')
            lines.append(f"{label} · {x:.5f}，分位 {q['rank']:.1f}% · {line}")
            eligible.append((label,q['rank']))
    add(f'{len(eligible)}/15 组可作同期限比较',lines or ['暂无可比数据'],{**ARCH,**PRICE},issues)

    # 08. No probabilities are manufactured from incomplete factor series.
    extremes=[k+(' 低侧' if rank<=10 else ' 高侧') for k,rank in eligible if rank<=10 or rank>=90]
    lines=['低侧看 P10，高侧看 P90。分位按同月同剩余期限统计。',
           '煤焦比走强条件 · 焦企收缩、焦炭去库，同时铁水企稳。若焦炭累库或铁水继续走弱，削弱该判断。',
           '煤焦比走弱条件 · 焦煤供应收紧，焦炭累库且钢厂压价。若口岸恢复、焦炭持续去库，需重新评估。']
    c=lab['condition']
    issues=['缺少足够的独立产业样本，情景不分配主观概率']
    if not c['missing']:
        lines.append('当期验证 · '+'、'.join(['焦企开工下降' if c['cut'] else '焦企开工未降',
                  '焦炭去库' if c['draw'] else '焦炭未去库','焦煤累库' if c['coalBuild'] else '焦煤未累库',
                  '铁水和盈利率同升' if c['demand'] else '铁水与盈利率未同升']))
    else:
        issues.append('产业数据不同期、过期或缺失，暂停联合判断')
    state='、'.join(extremes) if extremes else '可比较组未触及 P10 或 P90' if eligible else '无可比较样本'
    add(state,lines,ARCH,issues+delay)
    flagged=[f"{s['id']}" for s in rows if s['issues']]
    lines=[rows[i]['summary'] for i in (0,1,6,7)]
    if steel:
        delta=steel['values']['螺纹'][2]
        total=steel['values']['五大材'][2]
        lines.append(f"截至 {steel['day']}，五大材库存周变 {total:+.2f} 万吨，螺纹库存周变 {delta:+.2f} 万吨。"+
                     ('两者方向不同，应分别跟踪建材与板材。' if total*delta<0 else '继续核对品种间分化。'))
    lines.append('下次核验 · 跟踪螺纹表需、焦炭库存、铁水与同月比值是否相互印证。')
    add('盘后摘要 · '+market,lines,{},['需留意步骤 '+'、'.join(flagged)] if flagged else [])
    data['desk']=dict(date=market,steps=rows)
    meta=data['meta']
    meta['cutoffs']['workflow']=market
    meta['sources']['workflow']=dict(status='partial' if flagged else 'live',updatedAt=market,
                                     note='九步底稿按行情日重算，周度和月度各自标注观察期')
