'use strict';
// Redis key ทั้งหมดอยู่ที่นี่ที่เดียว
module.exports = {
  CHANNEL: 'raid:events',
  current: 'raid:current', // JSON ของ raid ที่กำลังเล่น
  hp: (raidId) => `raid:${raidId}:hp`,
  top: (raidId) => `raid:${raidId}:top`, // ZSET employeeId -> damage
  names: (raidId) => `raid:${raidId}:names`, // HASH employeeId -> display name
  ending: (raidId) => `raid:${raidId}:ending`, // lock กันจบ raid ซ้ำ
  // nonce ปัจจุบันของผู้เล่น 1 คนมีได้ทีละ 1 ค่า: ใช้แล้วหมดไป, ขอ session ใหม่จะทำให้ chain เก่าใช้ไม่ได้
  nonce: (raidId, empId) => `raid:${raidId}:nonce:${empId}`,
  flagOnce: (empId, reason) => `flag:${empId}:${reason}`,
  loginFail: (code) => `login:fail:${code}`,
  lastTap: (raidId, empId) => `raid:${raidId}:tap:${empId}`,
  quizPending: (empId) => `quiz:pending:${empId}`,
  quizCooldown: (empId) => `quiz:cd:${empId}`,
  charge: (raidId, empId, skill) => `raid:${raidId}:charge:${empId}:${skill}`,
};
