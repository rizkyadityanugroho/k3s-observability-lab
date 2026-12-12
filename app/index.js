const { metrics } = require('@opentelemetry/api');
const pino = require('pino-http')();
const express = require('express');
const { Client } = require('pg');
const app = express();

let client = null;
let connecting = false;

// Connects to Postgres with exponential backoff. It never throws, so a database
// that is still starting up (or briefly unreachable) cannot crash the process.
async function connectWithRetry() {
  if (connecting) return;
  connecting = true;
  for (let attempt = 1; ; attempt++) {
    const c = new Client();
    c.on('error', (err) => {
      pino.logger.warn({ err }, 'database connection lost');
      client = null;
      connecting = false;
      connectWithRetry();
    });
    try {
      await c.connect();
      client = c;
      connecting = false;
      pino.logger.info(`Connected to database (attempt ${attempt})`);
      return;
    } catch (err) {
      c.end().catch(() => {});
      const delayMs = Math.min(1000 * 2 ** Math.min(attempt, 5), 30000);
      pino.logger.warn({ err, attempt, delayMs }, 'database connect failed, retrying');
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

connectWithRetry();

const meter = metrics.getMeter('node-app');

const requestCount = meter.createCounter(
  'app.http.server.requests', {
    description: 'Number of completed HTTP requests',
    unit: '{request}'
  }
);

const requestDuration = meter.createHistogram(
  'app.http.server.duration', {
    description: 'HTTP server request duration',
    unit: 's'
  }
);

app.use(pino);

app.use((req, res, next) => {
  const startedAt = process.hrtime.bigint();

  res.on('finish', () => {
    const durationSeconds = Number(process.hrtime.bigint() - startedAt) / 1e9;

    const attributes = {
      'http.request.method': req.method,
      'http.route': req.route?.path || 'unmatched',
      'http.response.status_code': res.statusCode
    };

    requestCount.add(1, attributes);
    requestDuration.record(durationSeconds, attributes);
  });

  next();
});

function dbReady(res) {
  if (client) return true;
  res.status(503).send('Database not connected yet');
  return false;
}

app.get('/', (_req, res) => {
  res.send('OK');
});

app.get('/ready', (_req, res) => {
  if (!dbReady(res)) return;
  res.send('OK');
});

app.get('/slow', (req, res) => {
  setTimeout(() => {
    req.log.info('Slow response');
    res.send('Slow Response');
  }, 2000);
});

app.get('/error', (req, res) => {
  req.log.error('Intentional error');
  res.status(500).send('Intentional error');
});

app.get('/slow-db', async (req, res) => {
  if (!dbReady(res)) return;
  try {
    await client.query('SELECT pg_sleep(3)');
    req.log.info('Slow DB Response');
    res.send('Slow DB Response');
  } catch (err) {
    req.log.error({ err }, 'Slow DB query failed');
    res.status(500).send('Slow DB query failed');
  }
});

app.get('/error-db', async (req, res) => {
  if (!dbReady(res)) return;
  try {
    await client.query('SELECT * FROM nonexistent_table') //This will throw error
  } catch (err) {
    req.log.error({ err }, 'Intentional DB error');
    return res.status(500).send('Intentional DB error');
  }
  res.send('OK')
});

app.listen(process.env.PORT, () => pino.logger.info(`Listening on ${process.env.PORT}`));
