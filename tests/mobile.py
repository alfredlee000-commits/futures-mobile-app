"""Smoke-test the shipped HTML and JavaScript in the runner's Chrome."""
import functools
import shutil
import subprocess
import tempfile
import threading
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path


def test():
    browser=shutil.which('google-chrome') or shutil.which('chromium')
    with tempfile.TemporaryDirectory() as root:
        site=Path(root)/'site'
        shutil.copytree('public',site)
        index=site/'index.html'
        checks="""<script>
        const check=setInterval(()=>{
          if(!window.__app||!document.querySelector('#main .card')) return;
          clearInterval(check);
          const names={risk:'波动率配比',industry:'同日参考基差',audit:'历史数据核对',paths:'首次触及极值',q10y:'P50'};
          for(const [tab,label] of Object.entries(names)){
            window.__app.openLab(tab);
            const main=document.querySelector('#main');
            if(!main.textContent.includes(label)||document.documentElement.scrollWidth>innerWidth+1) {
              document.body.textContent='failed '+tab+' '+innerWidth+' / '+document.documentElement.scrollWidth;
              return;
            }
          }
          window.__app.go('workflow');
          const papers=document.querySelectorAll('details.paper');
          if(papers.length!==9) { document.body.textContent='step count failed'; return; }
          for(const el of papers) el.open=true;
          if(document.documentElement.scrollWidth>innerWidth+1) { document.body.textContent='overflow'; return; }
          const note=papers[0].querySelector('textarea');
          note.value='private <code>';
          note.dispatchEvent(new Event('input'));
          papers[0].querySelector('button').click();
          if(document.querySelector('#paper-01 textarea').value!==note.value ||
             !document.querySelector('#paper-01 .paper-state').textContent.includes('已复核')){
            document.body.textContent='review state failed';return;
          }
          document.body.textContent='mobile-views-ok';
        },100);
        </script>"""
        index.write_text(index.read_text().replace('</body>',checks+'</body>'))
        server=ThreadingHTTPServer(('127.0.0.1',0),functools.partial(SimpleHTTPRequestHandler,directory=str(site)))
        threading.Thread(target=server.serve_forever,daemon=True).start()
        result=subprocess.run([browser,'--headless','--disable-gpu','--window-size=390,844','--virtual-time-budget=5000',
                               '--user-data-dir='+str(Path(root)/'profile'),'--dump-dom',
                               f'http://127.0.0.1:{server.server_port}/'],capture_output=True,timeout=40,text=True)
        server.shutdown()
        if '<body>mobile-views-ok</body>' not in result.stdout and '>mobile-views-ok</body>' not in result.stdout:
            raise RuntimeError(result.stdout[-280:]+' '+result.stderr[-250:])
        print('Mobile research views OK')


if __name__=='__main__':
    test()
