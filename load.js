import http from 'k6/http';
import { check, sleep } from 'k6';
import { SharedArray } from 'k6/data';

const paths = new SharedArray('paths', () => ['/slow', '/error', '/slow-db', '/error-db']);
// Target worker node public IP. Required: pass with -e WORKER_IP=<ip>,
// or run ./run-load.sh to detect a running worker automatically.
const workerIp = __ENV.WORKER_IP;
if (!workerIp) {
  throw new Error('WORKER_IP is not set. Use run-load.sh or pass -e WORKER_IP=<worker public ip>');
}
const url = `http://${workerIp}`;
const headers = {
  'Host': 'node-api.local'
}
const x = 1;
const y = 80;

function randomIntFromInterval(min, max) { // min and max included 
  return Math.floor(Math.random() * (max - min + 1) + min);
}

export const options = {
  scenarios: {
    ramping: {
      executor: 'ramping-vus',
      stages: [
        { duration: '10s', target: 5 },
        { duration: '30s', target: 20 },
        { duration: '10s', target: 10 },
      ]
    }
  }
}


export default function () {
  http.get(url, {headers: headers});
  const j = randomIntFromInterval(x, y);
  if (j > y - 10 && j <= y) {
    http.get(`${url}${paths[3]}`, {headers: headers});
  } else if ( j > y - 20 && j <= y - 10 ) {
    http.get(`${url}${paths[2]}`, {headers: headers});
  } else if ( j > y - 30 && j <= y - 20 ) {
    http.get(`${url}${paths[1]}`, {headers: headers});
  } else if ( j > y - 40 && j <= y - 30 ) {
    http.get(`${url}${paths[0]}`, {headers: headers});
  }
  sleep(1); 
}
