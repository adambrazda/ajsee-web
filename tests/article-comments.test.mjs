import test from 'node:test';

import assert from 'node:assert/strict';

import {
  createArticleCommentsHandler as createRawHandler,
  resolveCommentStoreName
} from '../netlify/functions/article-comments.js';

const TEST_ENV = { COMMENTS_HASH_SALT: 'test-only-comments-secret-0123456789abcdef' };
const TEST_CONTEXT = { ip: '203.0.113.10' };

function createArticleCommentsHandler(options = {}) {
  const handler = createRawHandler({ env: TEST_ENV, ...options });
  return request => handler(request, TEST_CONTEXT);
}

function createMemoryStore() {
  const values =
    new Map();

  const metadata =
    new Map();

  return {
    values,
    async getWithMetadata(key,options={}) {return values.has(key)?{data:await this.get(key,options),metadata:metadata.get(key),etag:'etag-'+key}:null;},
    async set(key,body,options={}) {const r=await this.setJSON(key,JSON.parse(body),options);return r?{...r,etag:r.modified?'etag-'+key:undefined}:r;},

    async get(
      key,
      options = {}
    ) {
      if (!values.has(key)) {
        return null;
      }

      const value =
        structuredClone(
          values.get(key)
        );

      if (
        options.type === 'json'
      ) {
        return value;
      }

      return JSON.stringify(
        value
      );
    },

    async getMetadata(
      key
    ) {
      if (!values.has(key)) {
        return null;
      }

      return {
        metadata:
          metadata.get(key) || {}
      };
    },

    async setJSON(
      key,
      value,
      options = {}
    ) {
      if (
        options.onlyIfNew &&
        values.has(key)
      ) {
        return {
          modified:
            false
        };
      }

      values.set(
        key,
        structuredClone(value)
      );

      metadata.set(
        key,
        structuredClone(
          options.metadata || {}
        )
      );

      return {
        modified:
          true
      };
    },

    async delete(
      key
    ) {
      values.delete(key);
      metadata.delete(key);
    },

    async list({
      prefix = ''
    } = {}) {
      return {
        blobs:
          [...values.keys()]
            .filter((key) =>
              key.startsWith(
                prefix
              )
            )
            .sort()
            .map((key) => ({
              key
            }))
      };
    }
  };
}

function createPostRequest(
  body,
  {
    hostname =
      'https://ajsee.cz',

    ip =
      '203.0.113.10'
  } = {}
) {
  return new Request(
    `${hostname}/api/article-comments`,
    {
      method:
        'POST',

      headers: {
        'content-type':
          'application/json',

        origin:
          hostname,

        'x-nf-client-connection-ip':
          ip,

        'user-agent':
          'AJSEE comments test',

        'accept-language':
          'cs'
      },

      body:
        JSON.stringify(body)
    }
  );
}

function createGetRequest(
  query,
  hostname =
    'https://ajsee.cz'
) {
  const url =
    new URL(
      '/api/article-comments',
      hostname
    );

  for (
    const [key, value] of
    Object.entries(query)
  ) {
    url.searchParams.set(
      key,
      value
    );
  }

  return new Request(
    url,
    {
      method:
        'GET'
    }
  );
}

function validCommentBody(
  now
) {
  return {
    postType:
      'review',

    postId:
      'jesus-christ-superstar-london-2026',

    lang:
      'cs',

    name:
      'Testovací čtenář',

    email:
      'reader@example.com',

    comment:
      'Výborná recenze.',

    company:
      '',

    startedAt:
      now - 5_000
  };
}

test(
  'new comment is stored as pending and is not public',
  async () => {
    const now =
      Date.UTC(
        2026,
        6,
        21,
        12,
        0,
        0
      );

    const store =
      createMemoryStore();

    const handler =
      createArticleCommentsHandler({
        getStoreFn:
          () => store,

        nowFn:
          () => now,

        randomUUIDFn:
          () =>
            '11111111-1111-4111-8111-111111111111'
      });

    const postResponse =
      await handler(
        createPostRequest(
          validCommentBody(now)
        )
      );

    assert.equal(
      postResponse.status,
      202
    );

    assert.deepEqual(
      await postResponse.json(),
      {
        ok:
          true,

        id:
          '11111111-1111-4111-8111-111111111111',

        status:
          'pending'
      }
    );

    const pendingKey =
      [...store.values.keys()]
        .find((key) =>
          key.startsWith(
            'comments/pending/'
          )
        );

    assert.ok(
      pendingKey,
      'Pending comment must exist'
    );

    const getResponse =
      await handler(
        createGetRequest({
          postType:
            'review',

          postId:
            'jesus-christ-superstar-london-2026',

          lang:
            'cs'
        })
      );

    assert.equal(
      getResponse.status,
      200
    );

    assert.deepEqual(
      await getResponse.json(),
      {
        items: [],
        count: 0
      }
    );
  }
);

test(
  'approved comment is public without email address',
  async () => {
    const now =
      Date.UTC(
        2026,
        6,
        21,
        12,
        30,
        0
      );

    const store =
      createMemoryStore();

    const handler =
      createArticleCommentsHandler({
        getStoreFn:
          () => store,

        nowFn:
          () => now,

        randomUUIDFn:
          () =>
            '22222222-2222-4222-8222-222222222222'
      });

    await handler(
      createPostRequest(
        validCommentBody(now)
      )
    );

    const pendingKey =
      [...store.values.keys()]
        .find((key) =>
          key.startsWith(
            'comments/pending/'
          )
        );

    const pending =
      structuredClone(
        store.values.get(
          pendingKey
        )
      );

    pending.status =
      'approved';

    pending.moderatedAt =
      new Date(
        now + 1_000
      ).toISOString();

    pending.moderatedBy =
      'admin@example.com';

    const approvedKey =
      pendingKey.replace(
        'comments/pending/',
        'comments/approved/'
      );

    await store.setJSON(
      approvedKey,
      pending
    );

    await store.delete(
      pendingKey
    );

    const response =
      await handler(
        createGetRequest({
          postType:
            'review',

          postId:
            'jesus-christ-superstar-london-2026',

          lang:
            'cs'
        })
      );

    const body =
      await response.json();

    assert.equal(
      response.status,
      200
    );

    assert.equal(
      body.count,
      1
    );

    assert.equal(
      body.items[0].name,
      'Testovací čtenář'
    );

    assert.equal(
      body.items[0].comment,
      'Výborná recenze.'
    );

    assert.equal(
      Object.hasOwn(
        body.items[0],
        'email'
      ),
      false
    );

    assert.equal(
      Object.hasOwn(
        body.items[0],
        'moderatedBy'
      ),
      false
    );
  }
);

test(
  'second submission in the same minute is rate limited',
  async () => {
    const now =
      Date.UTC(
        2026,
        6,
        21,
        13,
        0,
        0
      );

    const store =
      createMemoryStore();

    let uuidCounter = 0;

    const handler =
      createArticleCommentsHandler({
        getStoreFn:
          () => store,

        nowFn:
          () => now,

        randomUUIDFn:
          () => {
            uuidCounter += 1;

            return (
              '33333333-3333-4333-8333-' +
              String(uuidCounter)
                .padStart(12, '0')
            );
          }
      });

    const first =
      await handler(
        createPostRequest(
          validCommentBody(now)
        )
      );

    const second =
      await handler(
        createPostRequest(
          {
            ...validCommentBody(now),

            comment:
              'Druhý komentář.'
          }
        )
      );

    assert.equal(
      first.status,
      202
    );

    assert.equal(
      second.status,
      429
    );

    assert.deepEqual(
      await second.json(),
      {
        error:
          'rate-limit-exceeded'
      }
    );
  }
);

test(
  'honeypot submission returns success but is not stored',
  async () => {
    const now =
      Date.UTC(
        2026,
        6,
        21,
        14,
        0,
        0
      );

    const store =
      createMemoryStore();

    const handler =
      createArticleCommentsHandler({
        getStoreFn:
          () => store,

        nowFn:
          () => now
      });

    const response =
      await handler(
        createPostRequest({
          ...validCommentBody(now),

          company:
            'Spam company'
        })
      );

    assert.equal(
      response.status,
      202
    );

    const pendingKeys =
      [...store.values.keys()]
        .filter((key) =>
          key.startsWith(
            'comments/pending/'
          )
        );

    assert.equal(
      pendingKeys.length,
      0
    );
  }
);

test(
  'cross-origin submission is rejected',
  async () => {
    const now =
      Date.UTC(
        2026,
        6,
        21,
        15,
        0,
        0
      );

    const store =
      createMemoryStore();

    const handler =
      createArticleCommentsHandler({
        getStoreFn:
          () => store,

        nowFn:
          () => now
      });

    const request =
      createPostRequest(
        validCommentBody(now)
      );

    const hostileRequest =
      new Request(
        request.url,
        {
          method:
            'POST',

          headers: {
            'content-type':
              'application/json',

            origin:
              'https://example.com'
          },

          body:
            JSON.stringify(
              validCommentBody(now)
            )
        }
      );

    const response =
      await handler(
        hostileRequest
      );

    assert.equal(
      response.status,
      403
    );

    assert.deepEqual(
      await response.json(),
      {
        error:
          'invalid-origin'
      }
    );
  }
);

test(
  'deploy preview uses isolated Blob store',
  () => {
    const request =
      new Request(
        'https://deploy-preview-42--ajsee.netlify.app/api/article-comments'
      );

    assert.equal(
      resolveCommentStoreName(
        request
      ),
      'article-comments-v1-preview-42'
    );
  }
);

test('missing or weak server secret and missing or invalid context IP fail closed before storage', async () => {
  const now = Date.UTC(2026, 11, 13, 12);
  for (const [env, context] of [
    [{}, TEST_CONTEXT],
    [{ COMMENTS_HASH_SALT: 'ajsee-comments-v1' }, TEST_CONTEXT],
    [TEST_ENV, {}],
    [TEST_ENV, { ip: 'not-an-ip' }]
  ]) {
    const handler = createRawHandler({
      env, nowFn: () => now,
      getStoreFn: () => assert.fail('storage must not be accessed')
    });
    const response = await handler(createPostRequest(validCommentBody(now)), context);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'comments-configuration-unavailable' });
  }
});

test('changing spoofed headers cannot evade the same trusted IP rate limit', async () => {
  const now = Date.UTC(2026, 11, 13, 12);
  const store = createMemoryStore();
  const handler = createRawHandler({ env: TEST_ENV, nowFn: () => now, getStoreFn: () => store });
  const first = createPostRequest(validCommentBody(now), { ip: '198.51.100.1' });
  const second = createPostRequest(validCommentBody(now), { ip: '198.51.100.2' });
  second.headers.set('x-forwarded-for', '198.51.100.3');
  second.headers.set('user-agent', 'changed');
  second.headers.set('accept-language', 'en');
  assert.equal((await handler(first, TEST_CONTEXT)).status, 202);
  assert.equal((await handler(second, TEST_CONTEXT)).status, 429);
  assert.equal((await handler(createPostRequest(validCommentBody(now)), { ip: '203.0.113.11' })).status, 202);
  const keys = [...store.values.keys()].filter(k => k.startsWith('rate/'));
  assert.equal(keys.length, 2);
  assert.ok(keys.every(k => /^rate\/\d{4}-\d{2}-\d{2}\/[a-f0-9]{64}\/\d+$/.test(k)));
  assert.ok(keys.every(k => !k.includes(TEST_CONTEXT.ip) && !k.includes(TEST_ENV.COMMENTS_HASH_SALT)));
});

test('HMAC is distinct across minute and store, and conditional writes permit only one concurrent submit', async () => {
  let now = Date.UTC(2026, 11, 13, 12);
  const stores = new Map();
  const handler = createRawHandler({
    env: TEST_ENV, nowFn: () => now,
    getStoreFn: ({name}) => {
      if (!stores.has(name)) stores.set(name, createMemoryStore());
      return stores.get(name);
    }
  });
  const post = (hostname) => handler(createPostRequest(validCommentBody(now), {hostname}), TEST_CONTEXT);
  const results = await Promise.all([post('https://ajsee.cz'), post('https://ajsee.cz')]);
  assert.deepEqual(results.map(r => r.status).sort(), [202, 429]);
  assert.equal((await post('https://deploy-preview-42--ajsee.netlify.app')).status, 202);
  now += 60_000;
  assert.equal((await post('https://ajsee.cz')).status, 202);
  const hashes = [...stores.values()].flatMap(s => [...s.values.keys()]
    .filter(k => k.startsWith('rate/')).map(k => k.split('/')[2]));
  assert.equal(hashes.length, 3);
  assert.equal(new Set(hashes).size, 3);
});

test('missing secret does not block public reads or honeypot, and ambiguous rate storage fails closed', async () => {
  const now = Date.UTC(2026, 11, 13, 12);
  const store = createMemoryStore();
  const handler = createRawHandler({ env: {}, nowFn: () => now, getStoreFn: () => store });
  const response = await handler(createGetRequest({ postType: 'review', postId: 'test', lang: 'cs' }));
  assert.equal(response.status, 200);
  assert.equal((await handler(createPostRequest({...validCommentBody(now), company: 'bot'}))).status, 202);
  assert.equal(store.values.size, 0);
  store.setJSON = async () => undefined;
  const guarded = createRawHandler({ env: TEST_ENV, nowFn: () => now, getStoreFn: () => store });
  assert.equal((await guarded(createPostRequest(validCommentBody(now)), TEST_CONTEXT)).status, 503);
  assert.equal(store.values.size, 0);
});

test('protected comment writes recover lost acknowledgements and deny uncertain admissions',async()=>{
 const now=Date.UTC(2026,11,13,12);
 for(const mode of ['rate-before','rate-lost','comment-before','comment-lost']){
  const store=createMemoryStore(),original=store.set.bind(store);
  store.set=async(key,body,opts)=>{
   const target=key.startsWith('rate/')?'rate':'comment';
   if(mode===target+'-before')throw Error('offline');
   const result=await original(key,body,opts);
   return mode===target+'-lost'?{modified:false}:result;
  };
  const handler=createArticleCommentsHandler({getStoreFn:()=>store,nowFn:()=>now});
  const response=await handler(createPostRequest(validCommentBody(now)));
  assert.equal(response.status,mode.endsWith('lost')?202:503,mode);
  assert.equal([...store.values.keys()].filter(k=>k.startsWith('comments/')).length,mode.endsWith('lost')?1:0);
 }
});

test('HOLD preserves approved public comments and rejects new submissions before storage',async(t)=>{
 const previous=process.env.AJSEE_PROTECTED_WRITE_MODE;
 t.after(()=>{if(previous===undefined)delete process.env.AJSEE_PROTECTED_WRITE_MODE;else process.env.AJSEE_PROTECTED_WRITE_MODE=previous;});
 process.env.AJSEE_PROTECTED_WRITE_MODE='active';
 const now=Date.UTC(2026,11,23,12),store=createMemoryStore();
 let opens=0;
 const handler=createArticleCommentsHandler({getStoreFn:()=>{opens++;return store;},nowFn:()=>now,randomUUIDFn:()=> '22222222-2222-4222-8222-222222222222'});
 // Seed a previously approved record in the isolated memory store, without requiring ACTIVE admission.
 const input=validCommentBody(now);
 const approved={id:'22222222-2222-4222-8222-222222222222',postType:input.postType,postId:input.postId,language:input.lang,name:input.name,email:input.email,comment:input.comment,status:'approved',createdAt:new Date(now).toISOString(),moderatedAt:new Date(now).toISOString(),moderatedBy:'admin@example.com'};
 const key=['comments','approved',approved.postType,approved.postId,approved.language,approved.createdAt.replace(/\D/g,'')+'-'+approved.id].join('/');
 await store.setJSON(key,approved);
 const before=structuredClone(store.values);
 process.env.AJSEE_PROTECTED_WRITE_MODE='hold';
 const response=await handler(createGetRequest({postType:'review',postId:'jesus-christ-superstar-london-2026',lang:'cs'}));
 assert.equal(response.status,200);
 const body=await response.json();
 assert.equal(body.count,1);
 assert.equal(body.items[0].comment,approved.comment);
 assert.equal(Object.hasOwn(body.items[0],'email'),false);
 assert.equal(Object.hasOwn(body.items[0],'moderatedBy'),false);
 const reads=opens;
 const blocked=await handler(createPostRequest(validCommentBody(now)));
 assert.equal(blocked.status,503);
 // Public API deliberately masks internal 503 reasons outside its allowlist.
 assert.deepEqual(await blocked.json(),{error:'comments-api-error'});
 assert.equal(opens,reads);
 assert.deepEqual(store.values,before);
});
