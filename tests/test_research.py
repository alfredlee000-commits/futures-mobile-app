import datetime as dt
import unittest
from scripts import research as r, refresh_industry as industry


class Research(unittest.TestCase):
    def test_cutoffs(self):
        self.assertEqual([r.band(x) for x in [-1,0,30,31,120,121,270,271]],
                         [None,'0–30','0–30','31–60','91–120','121–180','181–270',None])
        ref={ym:list(range(1,11)) for ym in ('2305','2505','2605')}
        ref.update({'2705':[999], '2609':[999], '1605':[999], '2805':[999]})
        q=r.reference(ref,'2705',5)
        self.assertEqual((q['n'],q['rank'],q['p50']),(30,50,5.5))
        self.assertNotIn('p50',r.reference(ref,'2605'))
        self.assertNotIn('z',r.reference({k:[1]*11 for k in ref},'2705',1))

    def test_study(self):
        def seq(values):
            return [dict(d=str(i),v=x,a=x,b=1) if x else None for i,x in enumerate(values)]
        q={'p50':1,'sd':0.05}
        hit=r.study(seq([.8,.9,.8,1,1,1,1]),0,q,'low')
        self.assertEqual((hit['result'],hit['sessions'],hit['adverse']),('hit',2,True))
        self.assertLess(hit['mae'],0)
        self.assertAlmostEqual(hit['b5'],hit['gross'])
        self.assertIsNone(hit['b10'])
        self.assertIsNone(r.study(seq([.8,1,1]),0,q,'low'))
        self.assertEqual(r.study(seq([1.3,1.2,1.1]),0,q,'high')['result'],'timeout')
        self.assertEqual(r.study(seq([1.3,1.2,1.1,None,1]),0,q,'high')['result'],'gap')
        self.assertNotIn('gross',r.summarize([{**hit,'ym':'2605'}]*10))

    def test_identity_and_risk(self):
        v={'RB/J':2,'J/JM':1.5,'RB/JM':3,'J/I':3,'RB/I':6}
        self.assertEqual(r.identities(v),[0,0])
        with self.assertRaises(ValueError):
            r.identities({**v,'RB/I':6.8})
        self.assertEqual(r.dynamics({},list(range(60)),60),({},[]))
        self.assertIsNone(r.moves({'J':{1:{'volume':0}}},[1],'J'))
        self.assertAlmostEqual(r.risk([1,2,3],[3,2,1])['rho'],-1)

    def test_release(self):
        html='独立焦企生产情况调查统计（20261225）全国230家独立焦企样本：产能利用率为69.03%，减0.66%；焦炭库存32.32万吨，减3万吨；炼焦煤总库存824.58万吨，增12.31万吨。'
        end=dt.date(2026,12,26)
        self.assertEqual(list(industry.parse(html,end))[0][1]['coke'],('32.32','-3'))
        self.assertFalse(list(industry.parse(html.replace('230家','其他'),end)))
        self.assertFalse(list(industry.parse(html,dt.date(2026,12,24))))
        self.assertIn('profit',r.condition({'profit':{'age':1,'published':'2026-12-24'}},'2026-12-24')['missing'])
