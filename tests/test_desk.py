import json
import unittest
from scripts import desk,desk_inputs,update_data
from unittest.mock import patch


class TestDesk(unittest.TestCase):
    def setUp(self):
        self.d=json.loads(update_data.DATA_PATH.read_text())

    def test_publication_cutoff(self):
        rows=desk_inputs.inputs({},'2026-12-16')
        self.assertEqual(set(rows),{'estate'})
        with patch.object(desk_inputs,'refresh',side_effect=OSError('offline')):
            self.assertEqual(desk_inputs.inputs({},'2027-01-20',True),desk_inputs.BASE)

    def test_steel(self):
        url='https://kucun.mysteel.com/a/26123115/test.html'
        samples='钢材产量库存速递（2026年12月31日）钢材总产量800.11万吨，周环比下降1万吨；总库存1275.53万吨。其中，螺纹钢产量180.20万吨，总库存445.02万吨；热轧板卷产量300.00万吨，总库存376.06万吨。'
        previous=desk_inputs.BASE['steel']
        new=desk_inputs.parse('steel',url,samples,previous,'2027-01-01')
        self.assertEqual(new['values']['螺纹'],[180.2,445.02,-3])
        self.assertIsNone(desk_inputs.parse('steel',url,samples,previous,'2026-12-30'))
        self.assertIsNone(desk_inputs.parse('steel',url,samples.replace('热轧','冷轧'),previous,'2027-01-01'))

    def test_macro(self):
        source='https://www.stats.gov.cn/sj/zxfb/202702/t20270218_123.html'
        text='2027年1—2月房屋新开工面积100万平方米，下降1%。房屋竣工面积200万平方米，增长1%。新建商品房销售面积90万平方米，同比下降2%。房地产开发投资40亿元，下降3%。'
        base=desk_inputs.BASE['estate']
        for url,expected in [(source,None),(source.replace('20270218','20270318'),'2027-02-28')]:
            got=desk_inputs.parse('estate',url,text,base,'2027-03-20')
            self.assertEqual(got and got['day'],expected)

    def test_build_missing_and_stale(self):
        lab=self.d['lab']
        lab['industry']={}
        lab['condition']={'missing':['profit']}
        lab['months']['m05']['bars']['J']=None
        for r in self.d['ratios']:
            if 'J' in r['key'].split('/'):
                r['m05'].update(status='missing',latest=None)
        desk.build(self.d)
        steps=self.d['desk']['steps']
        self.assertEqual(len(steps),9)
        self.assertTrue(steps[0]['issues'])
        self.assertNotIn('J/JM',next(x for x in steps[3]['lines'] if x.startswith(lab['months']['m05']['ym']+' · ')))
        self.assertTrue(steps[2]['issues'])
        self.assertTrue(steps[4]['issues'])
        self.assertEqual(self.d['meta']['cutoffs']['workflow'],lab['date'])

    def test_close_only(self):
        desk.build(self.d)
        step=self.d['desk']['steps'][3]
        for r in self.d['ratios']:
            a,b=r['key'].split('/')
            for mm in ('m01','m05','m09'):
                c=r[mm]
                if c['status']=='live':
                    self.assertIn(r['key']+' '+format(c['closes'][a]/c['closes'][b],'.5f'),
                                  next(x for x in step['lines'] if x.startswith(c['contractYm']+' ·')))
