'use strict';
// สกิลทั้งหมด: instant = ดาเมจก้อนเดียว, buff = เพิ่มดาเมจแตะชั่วคราว (เก็บใน Redis ด้วย TTL)
const INSTANT_SKILLS = ['critical', 'ultimate'];
const BUFF_SKILLS = ['overdrive', 'rally'];
const SKILLS = [...INSTANT_SKILLS, ...BUFF_SKILLS];

module.exports = { SKILLS, INSTANT_SKILLS, BUFF_SKILLS };
