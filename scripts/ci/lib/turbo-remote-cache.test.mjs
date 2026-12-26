// scripts/ci/lib/turbo-remote-cache.mjs のテスト。
// コンテナ認証情報があるときは fetch で SSM を読み、無いときだけ aws CLI を起動することを、両方を差し替えて検査する。
// Run: node --test scripts/ci/lib/turbo-remote-cache.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { signRequest } from './aws-sigv4.mjs';
import {
  connectCiRemoteCache,
  fetchCiSsmParameter,
} from './turbo-remote-cache.mjs';

const CONTAINER_CREDENTIALS_URL = 'http://169.254.170.2/v2/credentials/x';

/** コンテナ認証情報と SSM の応答を返す fetch。呼び出しを calls に残す。 */
function fakeAwsFetch(calls, overrides = {}) {
  return async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url) === CONTAINER_CREDENTIALS_URL)
      return (
        overrides.container?.() ??
        Response.json({
          AccessKeyId: 'CONTAINER-AK',
          SecretAccessKey: 'CONTAINER-SK',
          Token: 'CONTAINER-SESSION',
        })
      );
    const { Name } = JSON.parse(init.body);
    return (
      overrides.ssm?.(Name) ??
      Response.json({
        Parameter: {
          Value: Name.endsWith('/api-url')
            ? 'https://x.on.aws/'
            : `${Name.split('/').pop()}-value`,
        },
      })
    );
  };
}

/** 本物の取得関数を、fetch と aws CLI の起動だけ差し替えて接続する。 */
async function connectWithFakeAws(
  env,
  { overrides, assumeWriterRoleFn, readOnly } = {}
) {
  const calls = [];
  const execCalls = [];
  const logs = [];
  const summary = [];
  let published = null;
  const mode = await connectCiRemoteCache({
    processEnv: {
      TURBO_REMOTE_CACHE_PARAMETER_ROOT: '/r',
      EVENT_NAME: 'pull_request',
      ...env,
    },
    assumeWriterRoleFn,
    readOnly,
    fetchParameterFn: (name, opts) =>
      fetchCiSsmParameter(name, {
        ...opts,
        fetchFn: fakeAwsFetch(calls, overrides),
        exec: (file, args, options) => {
          execCalls.push({ file, args, env: options.env });
          return 'https://cli-value\n';
        },
      }),
    publishFn: vars => {
      published = vars;
    },
    log: m => logs.push(m),
    summaryFn: l => summary.push(l),
  });
  return {
    mode,
    published,
    execCalls,
    output: [...logs, ...summary].join('\n'),
    ssmCalls: calls.filter(c => c.url.startsWith('https://ssm.')),
    containerCalls: calls.filter(c => c.url === CONTAINER_CREDENTIALS_URL),
  };
}

const CONTAINER_ENV = {
  AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: '/v2/credentials/x',
};
const DEV_WRITER_ENV = {
  ...CONTAINER_ENV,
  EVENT_NAME: 'schedule',
  GITHUB_REF: 'refs/heads/dev',
  WRITER_ROLE_ARN: 'arn:role',
};
const assumeWriter = async () => ({
  AWS_ACCESS_KEY_ID: 'WRITER-AK',
  AWS_SECRET_ACCESS_KEY: 'WRITER-SK',
  AWS_SESSION_TOKEN: 'WRITER-SESSION',
});

test('読み取り経路: aws CLI を起動せず、コンテナ認証情報で署名した GetParameter を呼ぶ', async () => {
  // 環境に別の鍵があっても、読み取りはランナーのコンテナ認証情報を使う。
  const r = await connectWithFakeAws({
    ...CONTAINER_ENV,
    AWS_ACCESS_KEY_ID: 'AMBIENT-AK',
    AWS_SECRET_ACCESS_KEY: 'AMBIENT-SK',
  });
  assert.equal(r.mode, 'r', r.output);
  assert.equal(r.execCalls.length, 0);
  assert.deepEqual(r.published, {
    TURBO_API: 'https://x.on.aws',
    TURBO_TOKEN: 'read-token-value',
    TURBO_REMOTE_CACHE_MODE: 'r',
  });
  assert.deepEqual(
    r.ssmCalls.map(c => JSON.parse(c.init.body)),
    [
      { Name: '/r/turbo-remote-cache/api-url', WithDecryption: false },
      { Name: '/r/turbo-remote-cache/read-token', WithDecryption: true },
    ]
  );
  for (const { url, init } of r.ssmCalls) {
    assert.equal(url, 'https://ssm.ap-northeast-1.amazonaws.com/');
    assert.equal(init.method, 'POST');
    assert.ok(init.signal instanceof AbortSignal);
    assert.equal(init.headers['x-amz-target'], 'AmazonSSM.GetParameter');
    assert.equal(init.headers['x-amz-security-token'], 'CONTAINER-SESSION');
    assert.match(init.headers.authorization, /Credential=CONTAINER-AK\//);
    assert.match(
      init.headers.authorization,
      /SignedHeaders=content-type;host;x-amz-date;x-amz-security-token;x-amz-target,/
    );
  }
  assert.ok(r.containerCalls.every(c => c.init.signal instanceof AbortSignal));
  assert.match(r.output, /^turbo remote cache: mode=r \(ssm \d+\.\ds\)$/);
});

test('書き込み経路: assume した認証情報で署名し、コンテナ認証情報を取りに行かない', async () => {
  const r = await connectWithFakeAws(DEV_WRITER_ENV, {
    assumeWriterRoleFn: assumeWriter,
  });
  assert.equal(r.mode, 'rw', r.output);
  assert.equal(r.published.TURBO_TOKEN, 'write-token-value');
  assert.equal(r.execCalls.length, 0);
  assert.equal(r.containerCalls.length, 0);
  assert.equal(r.ssmCalls.length, 2);
  for (const { init } of r.ssmCalls) {
    assert.match(init.headers.authorization, /Credential=WRITER-AK\//);
    assert.equal(init.headers['x-amz-security-token'], 'WRITER-SESSION');
  }
});

test('書き込み用トークンを読めないときは、コンテナ認証情報で読み取りに倒す', async () => {
  const r = await connectWithFakeAws(DEV_WRITER_ENV, {
    assumeWriterRoleFn: assumeWriter,
    overrides: {
      ssm: name =>
        name.endsWith('/write-token')
          ? new Response('SECRET-BODY', { status: 400 })
          : undefined,
    },
  });
  assert.equal(r.mode, 'r', r.output);
  assert.match(
    r.output,
    /書き込みロールで接続情報を取得できなかった.*status=400/
  );
  assert.doesNotMatch(r.output, /SECRET-BODY/);
  assert.match(
    r.ssmCalls.at(-1).init.headers.authorization,
    /Credential=CONTAINER-AK\//
  );
});

test('コンテナ認証情報の環境変数が無いときは、両経路とも aws CLI で読む', async () => {
  const read = await connectWithFakeAws({});
  assert.equal(read.mode, 'r', read.output);
  assert.equal(read.execCalls.length, 2);
  assert.ok(read.execCalls.every(c => c.file === 'aws'));
  assert.equal(read.ssmCalls.length, 0);

  const write = await connectWithFakeAws(
    { ...DEV_WRITER_ENV, AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: undefined },
    { assumeWriterRoleFn: assumeWriter }
  );
  assert.equal(write.mode, 'rw', write.output);
  assert.equal(write.ssmCalls.length, 0);
  assert.ok(
    write.execCalls.every(c => c.env.AWS_ACCESS_KEY_ID === 'WRITER-AK')
  );
});

test('fetch の失敗は止めずに none とし、どこで落ちたかだけを出して応答本文や例外の文言を出さない', async () => {
  const failures = [
    {
      overrides: { ssm: () => new Response('SECRET-1', { status: 400 }) },
      expected: /status=400 .*code=ssm:http/,
    },
    {
      overrides: {
        ssm: () => {
          throw new TypeError('SECRET-2', { cause: { code: 'ECONNRESET' } });
        },
      },
      expected: /code=ssm:ECONNRESET/,
    },
    {
      overrides: { ssm: () => new Response('SECRET-3 is not json') },
      expected: /code=ssm:SyntaxError/,
    },
    {
      overrides: {
        container: () => new Response('SECRET-4', { status: 500 }),
      },
      expected: /status=500 .*code=container-credentials:http/,
    },
    {
      overrides: {
        container: () => {
          throw new DOMException('SECRET-5', 'TimeoutError');
        },
      },
      expected: /code=container-credentials:TimeoutError/,
    },
  ];
  for (const { overrides, expected } of failures) {
    const r = await connectWithFakeAws(CONTAINER_ENV, { overrides });
    assert.equal(r.mode, 'none');
    assert.equal(r.published, null);
    // CLI で取り直さない（取り直すと、fetch の経路が壊れても mode=r のまま気づけない）。
    assert.equal(r.execCalls.length, 0);
    assert.match(r.output, /読み取り用トークンを取得できなかった/);
    assert.match(r.output, expected);
    assert.doesNotMatch(r.output, /SECRET-|CONTAINER-/);
  }
});

test('readOnly（アクションの呼び方）: 書き込みロールの条件がそろっていても assume せず、コンテナ認証情報の有無で経路を選ぶ', async () => {
  const assumeWriterRoleFn = async () => {
    throw new Error('assume してはいけない');
  };
  const connect = env =>
    connectWithFakeAws(
      { ...DEV_WRITER_ENV, TURBO_TEAM: 'example-team', ...env },
      { assumeWriterRoleFn, readOnly: true }
    );

  const viaFetch = await connect({});
  assert.equal(viaFetch.mode, 'r', viaFetch.output);
  assert.equal(viaFetch.execCalls.length, 0);
  assert.equal(viaFetch.ssmCalls.length, 2);
  assert.equal(viaFetch.published.TURBO_TEAM, 'example-team');
  assert.equal(viaFetch.published.TURBO_CACHE, 'local:rw,remote:r');
  assert.doesNotMatch(viaFetch.output, /::warning::/);

  const viaCli = await connect({
    AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: undefined,
  });
  assert.equal(viaCli.mode, 'r', viaCli.output);
  assert.equal(viaCli.execCalls.length, 2);
  assert.equal(viaCli.ssmCalls.length, 0);
  assert.doesNotMatch(viaCli.output, /::warning::/);
});

test('既定の取得関数: 差し替えなしで fetch の経路を通り、AWS_REGION の SSM へ、送る本文を署名して呼ぶ', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', fakeAwsFetch(calls));
  let published = null;
  const mode = await connectCiRemoteCache({
    processEnv: {
      ...CONTAINER_ENV,
      AWS_REGION: 'us-west-2',
      TURBO_REMOTE_CACHE_PARAMETER_ROOT: '/r',
    },
    readOnly: true,
    publishFn: vars => {
      published = vars;
    },
    log: () => {},
    summaryFn: () => {},
  });
  assert.equal(mode, 'r');
  assert.equal(published.TURBO_TOKEN, 'read-token-value');

  const ssmCalls = calls.filter(c => c.url !== CONTAINER_CREDENTIALS_URL);
  assert.equal(ssmCalls.length, 2);
  for (const { url, init } of ssmCalls) {
    assert.equal(url, 'https://ssm.us-west-2.amazonaws.com/');
    const amzDate = init.headers['x-amz-date'];
    const expected = signRequest({
      method: 'POST',
      url,
      region: 'us-west-2',
      service: 'ssm',
      credentials: {
        accessKeyId: 'CONTAINER-AK',
        secretAccessKey: 'CONTAINER-SK',
        sessionToken: 'CONTAINER-SESSION',
      },
      headers: {
        'content-type': 'application/x-amz-json-1.1',
        'x-amz-target': 'AmazonSSM.GetParameter',
      },
      body: init.body,
      date: new Date(
        amzDate.replace(
          /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/,
          '$1-$2-$3T$4:$5:$6Z'
        )
      ),
    });
    assert.equal(init.headers.authorization, expected.authorization);
  }
});
