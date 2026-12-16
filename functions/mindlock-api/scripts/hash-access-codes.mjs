import fs from 'node:fs';
import crypto from 'node:crypto';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { Client, TablesDB, Query } from 'node-appwrite';

const args = new Set(process.argv.slice(2));
const isDryRun = args.has('--dry-run');
const isConfirmed = args.has('--confirm');

if (!isDryRun && !isConfirmed) {
  console.error('Refusing to run: pass --dry-run to validate or --confirm to apply updates.');
  process.exit(1);
}

const endpoint = process.env.APPWRITE_ENDPOINT;
const projectId = process.env.APPWRITE_PROJECT_ID;
const apiKey = process.env.APPWRITE_API_KEY;
const databaseId = process.env.DATABASE_ID || 'mindlock_db';
const codesPath = process.env.ACCESS_CODES_FILE || './access-codes.local.json';

if (!endpoint || !projectId || !apiKey) {
  console.error('Missing APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID, or APPWRITE_API_KEY.');
  process.exit(1);
}

let accessCodes;
try {
  accessCodes = JSON.parse(fs.readFileSync(codesPath, 'utf8'));
} catch (err) {
  console.error(`Failed to read access codes file: ${err.message}`);
  process.exit(1);
}

if (!accessCodes || typeof accessCodes !== 'object' || Array.isArray(accessCodes)) {
  console.error('Access codes file must be a JSON object mapping team_code to accessCode.');
  process.exit(1);
}

function hashAccessCode(accessCode) {
  const saltHex = crypto.randomBytes(16).toString('hex');
  const derivedKeyHex = crypto.scryptSync(accessCode, saltHex, 64).toString('hex');
  return `scrypt$${saltHex}$${derivedKeyHex}`;
}

const client = new Client()
  .setEndpoint(endpoint)
  .setProject(projectId)
  .setKey(apiKey);

const tablesDB = new TablesDB(client);

async function fetchAllTeams() {
  const allTeams = [];
  let cursor = null;

  while (true) {
    const queries = [Query.limit(100)];
    if (cursor) {
      queries.push(Query.cursorAfter(cursor));
    }

    const { rows } = await tablesDB.listRows({
      databaseId,
      tableId: 'teams',
      queries,
    });

    if (!rows || rows.length === 0) break;
    allTeams.push(...rows);

    if (rows.length < 100) break;
    cursor = rows[rows.length - 1].$id;
  }

  return allTeams;
}

const teams = await fetchAllTeams();

const seenTeamCodes = new Set();
const validationErrors = [];

for (const team of teams) {
  const code = team.team_code;
  if (!code) {
    validationErrors.push(`Team row ${team.$id} is missing team_code.`);
    continue;
  }
  if (seenTeamCodes.has(code)) {
    validationErrors.push(`Duplicate team_code in database: ${code}`);
    continue;
  }
  seenTeamCodes.add(code);

  const plainCode = accessCodes[code];
  if (typeof plainCode !== 'string' || plainCode.trim().length === 0) {
    validationErrors.push(`Missing or invalid access code for team_code: ${code}`);
  }
}

for (const jsonCode of Object.keys(accessCodes)) {
  if (!seenTeamCodes.has(jsonCode)) {
    validationErrors.push(`Unexpected team_code in JSON (not found in database): ${jsonCode}`);
  }
}

if (validationErrors.length > 0) {
  console.error('Validation failed. Aborting with 0 database updates:');
  for (const msg of validationErrors) {
    console.error(` - ${msg}`);
  }
  process.exit(1);
}

if (isDryRun) {
  console.log(`Dry run passed. ${teams.length} team(s) validated and ready to update.`);
  process.exit(0);
}

console.log(`Ready to update ${teams.length} team(s) in database "${databaseId}".`);
const rl = readline.createInterface({ input, output });
const answer = await rl.question('Type YES to proceed with updating access_code_hash: ');
rl.close();

if (answer.trim() !== 'YES') {
  console.log('Aborted by user. 0 teams updated.');
  process.exit(0);
}

const updatedTeams = [];

for (const team of teams) {
  try {
    const accessCodeHash = hashAccessCode(accessCodes[team.team_code]);
    await tablesDB.updateRow({
      databaseId,
      tableId: 'teams',
      rowId: team.$id,
      data: { access_code_hash: accessCodeHash },
    });
    updatedTeams.push(team.team_code);
  } catch (err) {
    console.error(`Update failed at ${team.team_code}: ${err.message}`);
    console.error(`Successfully updated before failure (${updatedTeams.length}): ${updatedTeams.join(', ') || 'none'}`);
    process.exit(1);
  }
}

console.log(`Completed. Successfully updated ${updatedTeams.length} team(s): ${updatedTeams.join(', ')}`);

