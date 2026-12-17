import {test} from 'node:test';
import assert from 'node:assert/strict';
import {siteLinks,browserEndpoint} from './siteLinks.js';

test('publish only explicit site links and remove query parameters from Web URLs',()=>{
  assert.deepEqual(siteLinks('[{"name":"Test","url":"https://example.org/"},{"name":"bad","url":"javascript:bad"},{"name":"query","url":"https://example.org/?id=1"}]'),
    [{name:'Test',url:'https://example.org/'}]);
  assert.deepEqual(siteLinks('invalid'),[]);
  assert.equal(browserEndpoint('https://example.org/zabbix/api_jsonrpc.php?id=1'),'https://example.org/zabbix/');
  assert.equal(browserEndpoint('https://example.org/rpc'),undefined);
  assert.equal(browserEndpoint(undefined,'https://example.org/zbx'),'https://example.org/zbx/');
});
