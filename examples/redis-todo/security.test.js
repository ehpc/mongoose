'use strict';

const assert = require('assert');
const { spawn } = require('child_process');
const server = spawn(process.execPath, ['server.js'], { cwd: __dirname });
const timer = setTimeout(() => {
  console.error('redis-todo integration timed out');
  server.kill();
  process.exit(1);
}, 30000);

async function request(method, path, body, token) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers['x-auth'] = token;
  const response = await fetch('http://127.0.0.1:5000' + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  assert(response.ok, `${method} ${path}: ${response.status} ${text}`);
  return JSON.parse(text);
}

async function run() {
  await new Promise((resolve, reject) => {
    server.stdout.on('data', (data) => {
      if (data.toString().includes('Server up at PORT:')) resolve();
    });
    server.stderr.on('data', (data) => process.stderr.write(data));
    server.once('error', reject);
    server.once('exit', (code) => reject(new Error(`server exited: ${code}`)));
  });
  const user = { name: 'Test User', username: 'test-user', email: 'test@example.invalid', password: 'test-password' };
  const created = await request('POST', '/user/create', user);
  const login = await request('POST', '/user/login', { username: user.username, password: user.password });
  assert(created.token && login.token);
  const todo = await request('POST', '/todo/create', { text: 'test task' }, login.token);
  const first = await request('GET', '/todo/all', undefined, login.token);
  const cached = await request('GET', '/todo/all', undefined, login.token);
  assert.strictEqual(first.todos[0].text, 'test task');
  assert.deepStrictEqual(cached.todos, first.todos);
  const updated = await request('POST', '/todo/update', { todoId: todo.todo._id, text: 'updated task' }, login.token);
  assert.strictEqual(updated.todo.text, 'updated task');
  await request('DELETE', '/todo/delete', { todoId: todo.todo._id }, login.token);
  await request('DELETE', '/user/delete', undefined, login.token);
}

run().then(() => {
  clearTimeout(timer);
  server.kill();
}, (err) => {
  clearTimeout(timer);
  console.error(err);
  server.kill();
  process.exitCode = 1;
});
