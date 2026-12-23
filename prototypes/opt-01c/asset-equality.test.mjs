import test from 'node:test';
import assert from 'node:assert/strict';
import {equalParsedAsset,matchesDependentAsset,matchesDependentBaseline} from './asset-equality.mjs';

test('parsed equality preserves semantic fallback and rejects malformed equal evidence',()=>{
 assert.equal(equalParsedAsset('{"x":[1,2],"y":true}','{"x":[1,2],"y":true}'),true);
 assert.equal(equalParsedAsset('{"y":true, "x":[1,2]}','{"x":[1,2],"y":true}'),true);
 assert.equal(equalParsedAsset('{"x":[2,1],"y":true}','{"x":[1,2],"y":true}'),false);
 assert.equal(equalParsedAsset(undefined,'{}'),false);
 assert.throws(()=>equalParsedAsset('invalid','invalid'),SyntaxError);
 assert.throws(()=>equalParsedAsset('invalid','{}'),SyntaxError);
});

test('bounded dependent comparison preserves exact bytes, property order, escapes and coverage',()=>{
 const html={'https://ajsee.cz/':'<main>český 🎭\n"\\</main>','https://ajsee.cz/en/':'<main>English</main>'};
 const raw=JSON.stringify({version:1,html});
 assert.equal(matchesDependentAsset(raw,html),true);
 assert.equal(matchesDependentAsset(raw+' ',html),false);
 assert.equal(matchesDependentAsset(raw,{...html,'https://ajsee.cz/en/':'changed'}),false);
 assert.equal(matchesDependentAsset(raw,{'https://ajsee.cz/en/':html['https://ajsee.cz/en/'],'https://ajsee.cz/':html['https://ajsee.cz/']}),false);
 assert.equal(matchesDependentAsset(raw,{'https://ajsee.cz/':html['https://ajsee.cz/']}),false);
 assert.equal(matchesDependentAsset(raw,undefined),false);
 assert.equal(matchesDependentAsset(undefined,undefined),true);
 assert.equal(matchesDependentAsset(undefined,{}),false);
 assert.equal(matchesDependentAsset('{"version":1,"html":{"x":1}}',{x:1}),false);
 const large={'https://ajsee.cz/':'🙂'.repeat(1024*1024),'https://ajsee.cz/en/':'\"\\'.repeat(1024*1024)};
 assert.equal(matchesDependentAsset(JSON.stringify({version:1,html:large}),large),true);
});

test('baseline comparison retains legacy equivalent JSON support without permitting changed pages',()=>{
 const html={a:'one',b:'two'};
 assert.equal(matchesDependentBaseline(JSON.stringify({version:1,html}),html),true);
 assert.equal(matchesDependentBaseline('{"html":{"b":"two", "a":"one"},"version":1}',html),true);
 assert.equal(matchesDependentBaseline('{"html":{"b":"tampered","a":"one"},"version":1}',html),false);
 assert.equal(matchesDependentBaseline('{"version":2,"html":{"a":"one","b":"two"}}',html),false);
 assert.throws(()=>matchesDependentBaseline('invalid',html),SyntaxError);
});
