import { dbOptions } from '../lib/config.mjs';
import mysql from 'mysql2/promise';
import fs from 'fs';

const sql = process.argv[2] || 'SELECT 1';
const db = await mysql.createConnection(dbOptions());
const [rows, fields] = await db.query(sql);
console.log(JSON.stringify({ sql, fields: fields?.map(f => f.name), rows }, null, 2).slice(0, 30000));
await db.end();
