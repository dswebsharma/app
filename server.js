'use strict';

/*
 * Database connection check app (Node.js + Express + MySQL / MariaDB)
 *
 * Pages:
 *   /        Connection status  - opens a fresh connection and reports the result
 *   /notes   Read / write test  - insert, list and delete rows in a small test table
 *   /info    Database info      - tables in the database and key server settings
 *   /health  Same check as "/" but as JSON, for use with curl
 *
 * Run:
 *   npm install
 *   cp .env.example .env     (then edit .env with your database details)
 *   npm start
 */

require('dotenv').config({ quiet: true });
const express = require('express');
const mysql = require('mysql2/promise');

// ---------------------------------------------------------------- settings

const dbConfig = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'test',
  connectTimeout: 5000, // give up after 5 seconds instead of hanging
  dateStrings: true,    // show dates exactly as the database returns them
};

const APP_PORT = Number(process.env.APP_PORT) || 3000;
const TEST_TABLE = 'dbcheck_notes'; // the only table this app creates

// Shared pool of connections, used by the /notes and /info pages.
const pool = mysql.createPool({ ...dbConfig, waitForConnections: true, connectionLimit: 5 });

// ---------------------------------------------------------------- database helpers

// Opens a brand-new connection every time, so it tests the full path:
// network -> port -> login -> database -> query.
async function testConnection() {
  const t0 = performance.now();
  const conn = await mysql.createConnection(dbConfig);
  const t1 = performance.now();
  try {
    const [rows] = await conn.query(
      `SELECT VERSION()       AS version,
              @@hostname      AS server_hostname,
              CURRENT_USER()  AS logged_in_as,
              DATABASE()      AS current_database,
              NOW()           AS server_time,
              CONNECTION_ID() AS connection_id`
    );
    const t2 = performance.now();
    return {
      ...rows[0],
      connect_ms: (t1 - t0).toFixed(1),
      query_ms: (t2 - t1).toFixed(1),
    };
  } finally {
    await conn.end();
  }
}

// Runs a query on the test table. If the table does not exist yet, it is
// created first and the query is run again.
async function queryTestTable(sql, params) {
  try {
    return await pool.query(sql, params);
  } catch (err) {
    if (err.code !== 'ER_NO_SUCH_TABLE') throw err;
    await pool.query(
      `CREATE TABLE IF NOT EXISTS ${TEST_TABLE} (
         id         INT AUTO_INCREMENT PRIMARY KEY,
         note       VARCHAR(255) NOT NULL,
         created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
       )`
    );
    return pool.query(sql, params);
  }
}

// Plain-language hints for the most common connection errors.
const ERROR_HINTS = {
  ECONNREFUSED: 'Nothing is accepting connections on that host and port. Check DB_HOST and DB_PORT, check the database service is running, and check its bind-address. If the database is on this same machine, use 127.0.0.1 rather than "localhost".',
  ETIMEDOUT: 'No reply from the database server. This is usually a firewall or cloud security group blocking the port, or a wrong DB_HOST.',
  ENOTFOUND: 'The host name in DB_HOST could not be resolved. Check the spelling.',
  EHOSTUNREACH: 'The database server cannot be reached over the network. Check DB_HOST and routing.',
  ER_ACCESS_DENIED_ERROR: 'The server was reached, but the login was rejected. Check DB_USER and DB_PASSWORD, and that this user is allowed to connect from this machine.',
  ER_DBACCESS_DENIED_ERROR: 'The login worked, but this user has no permission on the database in DB_NAME, or that database does not exist.',
  ER_BAD_DB_ERROR: 'The login worked, but the database named in DB_NAME does not exist.',
  ER_HOST_NOT_PRIVILEGED: 'The database server does not allow connections from this machine. Grant access for this host.',
  ER_HOST_IS_BLOCKED: 'This machine was blocked after too many failed connections. Run FLUSH HOSTS on the database server.',
  ER_CON_COUNT_ERROR: 'The database server has reached its maximum number of connections (max_connections).',
  ER_TABLEACCESS_DENIED_ERROR: 'The connection works, but this user lacks the permission named in the message above (for example CREATE, INSERT or DELETE).',
  PROTOCOL_CONNECTION_LOST: 'The connection was closed by the database server. Check that the server is still running.',
};

// ---------------------------------------------------------------- page helpers

// Makes any value safe to place inside a web page.
const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));

function layout(title, active, body) {
  const link = (href, label) =>
    `<a href="${href}"${href === active ? ' class="active"' : ''}>${label}</a>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} - Database check</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 0; background: #f5f6f8; color: #1c2430; }
  nav { background: #1c2430; padding: 0 24px; }
  nav a { display: inline-block; padding: 14px 16px; color: #c7cedb; text-decoration: none; }
  nav a.active { color: #fff; border-bottom: 3px solid #4f9cf9; }
  main { max-width: 900px; margin: 24px auto; padding: 0 24px; }
  h1 { font-size: 22px; } h2 { font-size: 17px; margin-top: 28px; }
  table { width: 100%; border-collapse: collapse; background: #fff; margin: 12px 0; }
  th, td { text-align: left; padding: 8px 12px; border: 1px solid #dfe3ea; font-size: 14px; }
  th { background: #eef1f5; }
  td.key { width: 220px; font-weight: 600; background: #fafbfc; }
  .badge { display: inline-block; padding: 6px 14px; border-radius: 4px; font-weight: 700; color: #fff; }
  .ok { background: #1e8e3e; } .fail { background: #c5221f; }
  .error { background: #fdecea; border: 1px solid #f5c2c0; padding: 12px 16px; border-radius: 4px; }
  .error code { font-weight: 700; }
  form.inline { display: inline; }
  input[type=text] { padding: 8px; width: 60%; font-size: 14px; }
  button { padding: 8px 14px; font-size: 14px; cursor: pointer; }
  .muted { color: #667085; font-size: 13px; }
</style>
</head>
<body>
<nav>
  ${link('/', '1. Connection status')}
  ${link('/notes', '2. Read / write test')}
  ${link('/info', '3. Database info')}
</nav>
<main>
${body}
</main>
</body>
</html>`;
}

// Two-column table: label on the left, value on the right.
function keyValueTable(pairs) {
  return `<table>${pairs
    .map(([key, value]) => `<tr><td class="key">${esc(key)}</td><td>${esc(value)}</td></tr>`)
    .join('')}</table>`;
}

function dataTable(headers, rows) {
  if (rows.length === 0) return '<p class="muted">No rows.</p>';
  return `<table><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${rows
    .map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`)
    .join('')}</table>`;
}

function errorBox(err) {
  const code = err.code || 'UNKNOWN';
  const hint = ERROR_HINTS[code];
  return `<div class="error">
    <p><code>${esc(code)}</code>${err.errno ? ` (error number ${esc(err.errno)})` : ''}</p>
    <p>${esc(err.message || 'No error message was returned.')}</p>
    ${hint ? `<p><strong>What this usually means:</strong> ${esc(hint)}</p>` : ''}
  </div>`;
}

// The settings the app is using. The password itself is never shown.
function settingsTable() {
  return keyValueTable([
    ['Host (DB_HOST)', dbConfig.host],
    ['Port (DB_PORT)', dbConfig.port],
    ['Database (DB_NAME)', dbConfig.database],
    ['User (DB_USER)', dbConfig.user],
    ['Password (DB_PASSWORD)', dbConfig.password ? 'set (hidden)' : 'EMPTY'],
  ]);
}

// ---------------------------------------------------------------- web app

const app = express();
app.use(express.urlencoded({ extended: false })); // read values posted from forms

// Page 1: connection status
app.get('/', async (req, res) => {
  let body = '<h1>Connection status</h1>';
  try {
    const r = await testConnection();
    body += `<p><span class="badge ok">CONNECTED</span></p>
      <h2>Settings in use</h2>${settingsTable()}
      <h2>What the database server replied</h2>${keyValueTable([
        ['Server version', r.version],
        ['Server host name', r.server_hostname],
        ['Logged in as', r.logged_in_as],
        ['Current database', r.current_database],
        ['Server time', r.server_time],
        ['Connection ID', r.connection_id],
        ['Time to connect and log in', `${r.connect_ms} milliseconds`],
        ['Time to run the test query', `${r.query_ms} milliseconds`],
      ])}`;
    res.send(layout('Connection status', '/', body));
  } catch (err) {
    body += `<p><span class="badge fail">NOT CONNECTED</span></p>
      ${errorBox(err)}
      <h2>Settings in use</h2>${settingsTable()}`;
    res.status(503).send(layout('Connection status', '/', body));
  }
});

// Page 2: read / write test
app.get('/notes', async (req, res) => {
  res.locals.active = '/notes';
  const [[{ total }]] = await queryTestTable(`SELECT COUNT(*) AS total FROM ${TEST_TABLE}`);
  const [notes] = await queryTestTable(
    `SELECT id, note, created_at FROM ${TEST_TABLE} ORDER BY id DESC LIMIT 50`
  );
  const rows = notes.map((n) => [
    esc(n.id),
    esc(n.note),
    esc(n.created_at),
    `<form class="inline" method="post" action="/notes/${esc(n.id)}/delete"><button>Delete</button></form>`,
  ]);
  const body = `<h1>Read / write test</h1>
    <p class="muted">Adding a row tests INSERT, the list tests SELECT, and Delete tests DELETE.
      Rows are stored in the table <code>${TEST_TABLE}</code>, which this app creates if it is missing.</p>
    <form method="post" action="/notes">
      <input type="text" name="note" maxlength="255" placeholder="Type any text and press Add" required>
      <button>Add</button>
    </form>
    <h2>Rows in the table: ${esc(total)}${total > 50 ? ' (showing the newest 50)' : ''}</h2>
    ${dataTable(['ID', 'Note', 'Created at', ''], rows)}`;
  res.send(layout('Read / write test', '/notes', body));
});

app.post('/notes', async (req, res) => {
  res.locals.active = '/notes';
  const note = String(req.body?.note ?? '').trim().slice(0, 255);
  if (note) {
    await queryTestTable(`INSERT INTO ${TEST_TABLE} (note) VALUES (?)`, [note]);
  }
  res.redirect('/notes');
});

app.post('/notes/:id/delete', async (req, res) => {
  res.locals.active = '/notes';
  const id = Number.parseInt(req.params.id, 10);
  if (Number.isInteger(id)) {
    await queryTestTable(`DELETE FROM ${TEST_TABLE} WHERE id = ?`, [id]);
  }
  res.redirect('/notes');
});

// Page 3: database info
app.get('/info', async (req, res) => {
  res.locals.active = '/info';
  const [tables] = await pool.query(
    `SELECT TABLE_NAME AS name,
            ENGINE     AS engine,
            TABLE_ROWS AS row_estimate,
            ROUND((DATA_LENGTH + INDEX_LENGTH) / 1024, 1) AS size_kb,
            TABLE_COLLATION AS collation
       FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE()
      ORDER BY TABLE_NAME
      LIMIT 200`
  );
  const [variables] = await pool.query(
    `SHOW VARIABLES WHERE Variable_name IN
       ('version', 'version_comment', 'hostname', 'port', 'character_set_server',
        'collation_server', 'time_zone', 'max_connections', 'wait_timeout', 'max_allowed_packet')`
  );
  const [status] = await pool.query(
    `SHOW GLOBAL STATUS WHERE Variable_name IN
       ('Uptime', 'Threads_connected', 'Max_used_connections')`
  );
  const body = `<h1>Database info</h1>
    <h2>Tables in "${esc(dbConfig.database)}": ${tables.length}</h2>
    ${dataTable(
      ['Table', 'Engine', 'Rows (estimate)', 'Size (kilobytes)', 'Collation'],
      tables.map((t) => [esc(t.name), esc(t.engine), esc(t.row_estimate), esc(t.size_kb), esc(t.collation)])
    )}
    <h2>Server settings</h2>
    ${keyValueTable(variables.map((v) => [v.Variable_name, v.Value]))}
    <h2>Server activity</h2>
    ${keyValueTable(status.map((s) => [s.Variable_name, s.Value]))}`;
  res.send(layout('Database info', '/info', body));
});

// Same check as page 1, as JSON. Example:  curl -i http://localhost:3000/health
app.get('/health', async (req, res) => {
  try {
    res.json({ status: 'ok', ...(await testConnection()) });
  } catch (err) {
    res.status(503).json({ status: 'error', code: err.code || 'UNKNOWN', message: err.message });
  }
});

app.use((req, res) => {
  res.status(404).send(layout('Not found', '', '<h1>Page not found</h1>'));
});

// Any database error on /notes or /info lands here and is shown on the page
// instead of crashing the app.
app.use((err, req, res, next) => {
  console.error(`[error] ${req.method} ${req.url}: ${err.code || ''} ${err.message}`);
  const body = `<h1>Database error</h1><p><span class="badge fail">FAILED</span></p>${errorBox(err)}`;
  res.status(503).send(layout('Database error', res.locals.active || '', body));
});

app.listen(APP_PORT, async () => {
  console.log(`App running:  http://localhost:${APP_PORT}`);
  console.log(`Database:     ${dbConfig.user}@${dbConfig.host}:${dbConfig.port}/${dbConfig.database}`);
  try {
    const r = await testConnection();
    console.log(`Connection:   OK (server version ${r.version}, connected in ${r.connect_ms} milliseconds)`);
  } catch (err) {
    console.log(`Connection:   FAILED - ${err.code || 'UNKNOWN'}: ${err.message}`);
    console.log('              The app keeps running; open the page above for details.');
  }
});
