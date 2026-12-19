-- พนักงานปลอม E0001–E0300 สำหรับ dev/load test เท่านั้น ห้ามรันบน production
INSERT INTO employees (employee_code, display_name, department)
SELECT 'E' || lpad(n::text, 4, '0'), 'พนักงาน ' || n, (ARRAY['IT','HR','Sales','Finance','Ops'])[1 + (n % 5)]
FROM generate_series(1, 300) AS n
ON CONFLICT (employee_code) DO NOTHING;
