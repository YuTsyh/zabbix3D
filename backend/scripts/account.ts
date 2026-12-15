import '../src/env.js';
import { prompt } from './prompt.js';
import { prisma } from '../src/prisma.js';
import { hashPassword } from '../src/utils/crypto.js';

const username = (await prompt('New username: ')).trim();
if (!username || username.length > 80) throw new Error('Choose a name of 1–80 characters');
const role = (await prompt('Role [VIEWER/ADMIN, default VIEWER]: ')).trim().toUpperCase() || 'VIEWER';
if (!['ADMIN', 'VIEWER'].includes(role)) throw new Error('Invalid role');
const password = await prompt('Password (hidden): ', true);
if (password.length < 14 || password !== await prompt('Repeat password: ', true)) throw new Error('Use 14+ matching characters');
try {
  if (await prisma.user.findUnique({ where: { username } })) throw new Error('This account already exists');
  await prisma.user.create({ data: { username, role, passwordHash: await hashPassword(password) } });
  console.log('Account created.');
} finally { await prisma.$disconnect(); }
