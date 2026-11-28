import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baseProject, buildAll, contentOf, fileAt, errorsOf, findIssue, describeIssues } from './helpers.js';
import { parseConfig } from '../js/core/syntax.js';
import { projectToYaml, parseProjectYaml } from '../js/core/yaml-io.js';
import { stripIds } from '../js/core/schema.js';

const SHARED = 'conf.d/00-shared.conf';

const expectIssue = (b, level, path, re) => {
  const hit = findIssue(b, level, path, re);
  assert.ok(hit, `expected ${level} at ${path} matching ${re}\n--- got:\n${describeIssues(b)}`);
  return hit;
};

const withFormats = (...formats) => {
  const p = baseProject();
  p.settings.format.headerComments = false;
  p.http.logFormats.push(...formats.map((f) => ({ escape: '', ...f })));
  return p;
};

test('no http block settings: no shared file', () => {
  assert.equal(fileAt(buildAll(baseProject()), SHARED), undefined);
});

test('log formats are written to the shared http file, one quoted string per line', () => {
  const p = withFormats(
    { name: 'main', format: '$remote_addr - $remote_user [$time_local] "$request"\n  $status $body_bytes_sent\n\n"$http_user_agent"' },
    { name: 'json', escape: 'json', format: "{\"time\":\"$time_iso8601\",\"uri\":\"$request_uri\"}" },
    { name: 'quote', format: `it's "x"` },
  );
  p.servers[0].blocks[0].logging.accessLog = '/var/log/nginx/app.log';
  p.servers[0].blocks[0].logging.accessLogFormat = 'json';
  const b = buildAll(p);
  const text = contentOf(b, SHARED);
  assert.equal(text, [
    `log_format main '$remote_addr - $remote_user [$time_local] "$request" '`,
    `                '$status $body_bytes_sent '`,
    `                '"$http_user_agent"';`,
    `log_format json escape=json '{"time":"$time_iso8601","uri":"$request_uri"}';`,
    `log_format quote 'it\\'s "x"';`,
    '',
  ].join('\n'));
  const parsed = parseConfig(text);
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.statements[0].args, ['main', '$remote_addr - $remote_user [$time_local] "$request" ', '$status $body_bytes_sent ', '"$http_user_agent"']);
  assert.deepEqual(parsed.statements[2].args, ['quote', `it's "x"`]);
  assert.deepEqual(errorsOf(b), [], describeIssues(b));
  assert.ok(!b.issues.some((i) => /"json" log format, which must be defined/.test(i.message)), describeIssues(b));
  expectIssue(b, 'info', 'http.logFormats', /nginx\.conf on the server/);
});

test('custom http directives follow the generated definitions and are checked in the http context', () => {
  const p = withFormats({ name: 'main', format: '$remote_addr' });
  p.rateLimitZones.push({ name: 'api', key: '$binary_remote_addr', size: '10m', rate: '10r/s' });
  p.http.customDirectives = 'server_tokens off;\nlisten 80;';
  const b = buildAll(p);
  const lines = contentOf(b, SHARED).split('\n');
  assert.ok(lines.indexOf("log_format main '$remote_addr';") < lines.indexOf('limit_req_zone $binary_remote_addr zone=api:10m rate=10r/s;'));
  assert.ok(lines.indexOf('limit_req_zone $binary_remote_addr zone=api:10m rate=10r/s;') < lines.indexOf('server_tokens off;'));
  const issue = expectIssue(b, 'error', 'http.customDirectives', /"listen" is not allowed/);
  assert.equal(issue.file, SHARED);
  assert.equal(issue.line, lines.indexOf('listen 80;') + 1);
});

test('log format names and contents are validated', () => {
  const p = withFormats(
    { name: '', format: '$remote_addr' },
    { name: 'bad-name', format: '$remote_addr' },
    { name: 'combined', format: '$remote_addr' },
    { name: 'main', format: '$remote_addr' },
    { name: 'main', format: '$remote_addr' },
    { name: 'empty', format: '  \n ' },
    { name: 'dup', format: '$remote_addr' },
  );
  p.http.customDirectives = "log_format dup '$status';";
  const b = buildAll(p);
  expectIssue(b, 'error', 'http.logFormats.0.name', /required/);
  expectIssue(b, 'error', 'http.logFormats.1.name', /letters, digits and underscores/);
  expectIssue(b, 'error', 'http.logFormats.2.name', /built into Nginx/);
  expectIssue(b, 'error', 'http.logFormats.4.name', /defined twice/);
  expectIssue(b, 'error', 'http.logFormats.5.format', /Enter the format/);
  expectIssue(b, 'error', 'http.logFormats.6.name', /custom http directives/);
  assert.ok(!findIssue(b, 'error', 'http.logFormats.3.name'), describeIssues(b));
});

test('escape options note the Nginx version they need', () => {
  const b = buildAll(withFormats({ name: 'j', escape: 'json', format: '$status' }, { name: 'n', escape: 'none', format: '$status' }));
  expectIssue(b, 'info', 'http.logFormats.0.escape', /1\.11\.8/);
  expectIssue(b, 'info', 'http.logFormats.1.escape', /1\.13\.10/);
});

test('a format defined only in custom http directives also counts as defined', () => {
  const p = baseProject();
  p.http.customDirectives = "log_format main '$remote_addr';";
  p.servers[0].blocks[0].logging.perLocation = true;
  const b = buildAll(p);
  assert.ok(!b.issues.some((i) => /"main" log format, which must be defined/.test(i.message)), describeIssues(b));
});

test('an undefined format still asks for a definition', () => {
  const p = baseProject();
  p.servers[0].blocks[0].logging.perLocation = true;
  const b = buildAll(p);
  expectIssue(b, 'info', 'servers.0.blocks.0.logging', /Settings → http block/);
});

test('the shared file must load before server configurations that use its log formats', () => {
  const p = withFormats({ name: 'json', format: '$status' });
  p.servers[0].blocks[0].logging.accessLog = '/var/log/nginx/app.log';
  p.servers[0].blocks[0].logging.accessLogFormat = 'json';
  p.settings.sharedHttpPath = 'conf.d/zz-shared.conf';
  const b = buildAll(p);
  expectIssue(b, 'error', 'settings.sharedHttpPath', /conf\.d\/external\.conf uses the log format "json", but nginx loads it before conf\.d\/zz-shared\.conf/);
  p.settings.sharedHttpPath = SHARED;
  assert.deepEqual(errorsOf(buildAll(p)), []);
  p.servers[0].blocks[0].locations[0].enabled = false;
  p.servers[0].blocks[0].logging.accessLog = '';
  p.servers[0].blocks[0].locations[0].logging.accessLog = '/var/log/nginx/x.log';
  p.servers[0].blocks[0].locations[0].logging.accessLogFormat = 'json';
  p.settings.sharedHttpPath = 'conf.d/zz-shared.conf';
  assert.ok(!findIssue(buildAll(p), 'error', 'settings.sharedHttpPath', /uses the log format/));
});

test('http block settings survive a YAML round trip and stay out of YAML when empty', () => {
  assert.ok(!projectToYaml(baseProject()).includes('http:'));
  const p = withFormats({ name: 'json', escape: 'json', format: '{"a":"$a",\n"b":"$b"}' });
  p.http.customDirectives = 'server_tokens off;\n';
  const text = projectToYaml(p);
  assert.ok(text.includes('logFormats:'), text);
  const back = parseProjectYaml(text);
  assert.deepEqual(back.errors, []);
  assert.deepEqual(stripIds(back.project.http), stripIds(p.http));
  assert.equal(contentOf(buildAll(back.project), SHARED), contentOf(buildAll(p), SHARED));
});
