# TripMate

แอปวางแผนเที่ยวภาษาไทยสำหรับมือถือและเดสก์ท็อป สร้างทริปโดยเลือกวันเริ่มและวันสิ้นสุด ระบบสร้างแท็บแผนรายวันให้ พร้อมรายการอยากไป ร้านอาหาร และรายจ่ายทริป

- ย้ายสถานที่จาก “อยากไป” เข้าแผนของวันที่เลือกได้ทันที
- รายจ่ายระบุคนจ่ายและแสดงยอดรวมแยกตามสกุลเงิน
- ข้อมูลจริงเป็นของบัญชีเจ้าของทริป โหมดตัวอย่างเก็บข้อมูลแยกไว้ในเบราว์เซอร์

## เปิดบนเครื่อง

ต้องใช้ Node.js 22 ขึ้นไป

```sh
npm run dev
npm run build
npm test
```

เปิด http://localhost:3000 เพื่อใช้งาน หรือเปิด http://localhost:3000/?demo=1 เพื่อเข้าทริปตัวอย่างโดยตรง

## เชื่อม Supabase

1. เปิด SQL Editor ของโปรเจกต์ Supabase ที่ต้องการใช้ แล้วรันไฟล์ [migration](supabase/migrations/20261207000000_initial.sql) เพื่อสร้างตารางและกำหนดสิทธิ์ Row Level Security
2. เปิดผู้ให้บริการ Email ใน Authentication แล้วเปิด Confirm email เพื่อให้สมัครผ่านรหัสยืนยัน
3. ที่ Authentication → Email Templates → Confirm signup ให้ใส่ `{{ .Token }}` ในเนื้อหาอีเมล เช่น `<p>รหัสยืนยัน TripMate: {{ .Token }}</p>` ผู้ใช้จะนำรหัสมากรอกในหน้า TripMate
4. ตั้งค่า custom SMTP สำหรับการส่งอีเมลถึงผู้สมัครจริง ระบบส่งอีเมลเริ่มต้นของ Supabase จำกัดผู้รับและอัตราการส่ง
5. คัดลอก `.env.example` ไปที่ `.env.local` แล้วกรอก Project URL และ Publishable key จาก Supabase

API ใช้คุกกี้ HttpOnly และส่ง access token ของผู้ใช้ไปยัง Supabase เพื่อให้ฐานข้อมูลตรวจสิทธิ์ตามบัญชี ใช้ Publishable key สำหรับการตั้งค่า โดยคงสิทธิ์ service role ไว้สำหรับงานดูแลระบบ

## Deploy บน Vercel

1. Import repo `nutthapongdev/TripMate` เข้า Vercel เลือกโฟลเดอร์รากของ repo
2. ใช้ค่า `vercel.json` ใน repo ซึ่งกำหนดให้ใช้ไฟล์หน้าเว็บใน `public` และ API ที่ `/api/tripmate`
3. เพิ่ม `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` และ `APP_URL` ใน Project → Settings → Environment Variables ตั้ง `APP_URL` เป็น URL HTTPS ของ TripMate แล้ว deploy
4. ตั้ง Supabase Authentication → URL Configuration → Site URL ให้ตรงกับ URL เว็บจริง
5. ทดสอบสมัครด้วยบัญชีทดสอบ ยืนยันอีเมล สร้างทริป เพิ่มรายการ เข้าระบบจากอีกเบราว์เซอร์ และตรวจว่าบัญชีอื่นเปิดทริปเดียวกันไม่ได้

## เครดิตภาพ

Mount Fuji view from Lake Kawaguchi 2024-12-01 โดย [LMP 2001](https://commons.wikimedia.org/wiki/File:Mount_Fuji_view_from_Lake_Kawaguchi_2024-12-01.jpg) ใช้ภายใต้ [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)

## แผนที่รายวัน

เลือกพิกัดในฟอร์มกิจกรรมด้วยการค้นหาจาก Photon หรือกรอกละติจูดและลองจิจูดเอง แผนที่ใช้ Leaflet และแผ่นแผนที่ OpenStreetMap หมุดแสดงตามลำดับกิจกรรมของวันที่เลือก เส้นประเชื่อมกิจกรรมที่มีพิกัดติดกัน

Google Maps เปิดด้วยลิงก์มาตรฐานและแบ่งเส้นทางตามจำนวนจุดแวะที่รองรับบนมือถือ ระบบใช้บริการสาธารณะที่ไม่ต้องตั้งค่า API key แบบเสียเงิน

ฐานข้อมูลเดิมให้รัน `supabase/migrations/20261207000100_trip_item_coordinates.sql` ก่อนเผยแพร่โค้ดรุ่นนี้ ฐานข้อมูลใหม่ให้รัน migration ตามลำดับชื่อไฟล์

## รัน migration อัตโนมัติ

เพิ่ม GitHub Actions secret ชื่อ `SUPABASE_DB_URL` ด้วย Connection string แบบ **Session pooler** ของโปรเจกต์ TripMate หากรหัสผ่านมีอักขระพิเศษให้เข้ารหัสส่วนรหัสผ่านของ URL ก่อนบันทึก

สำหรับฐานข้อมูล TripMate ที่รันสอง migration แรกผ่าน SQL Editor แล้ว ให้รัน workflow **Supabase migrations** จาก `main` ครั้งแรกโดยเลือก **Mark the two migrations already applied to TripMate as applied** เพื่อบันทึกประวัติเดิม จากนั้นทุก push เข้า `main` ที่แก้ไฟล์ใน `supabase/migrations/` จะรัน migration ที่ยังไม่เคยใช้ตามลำดับ
