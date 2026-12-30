# สำรองเฟิร์มแวร์เดิมในบอร์ด แล้วแฟลชเวอร์ชันใหม่
#   & "D:\Macro Control Center\firmware\flash.ps1"
#   -Port COM5     ใช้พอร์ตอื่น
#   -SkipBackup    ไม่สำรองก่อนแฟลช
#   -Version 2.1.0 กลับไปใช้เวอร์ชันก่อน
param([string]$Port = 'COM3', [switch]$SkipBackup, [ValidateSet('2.1.0', '2.2.0')][string]$Version = '2.2.0')

[Console]::OutputEncoding = [Text.Encoding]::UTF8
$bin = Join-Path $PSScriptRoot "build-$Version"
$backup = Join-Path $PSScriptRoot '..\_backup_2026-12-30\board_flash_before_2.1.0.bin'
$esptool = Get-ChildItem "$env:LOCALAPPDATA\Arduino15\packages\esp32\tools\esptool_py\*\esptool.exe" -ErrorAction SilentlyContinue |
    Select-Object -Last 1 -ExpandProperty FullName

function Stop-Flash($text) { Write-Host "`n$text" -ForegroundColor Red; exit 1 }
function Wait-Button($text) { Write-Host "`n$text" -ForegroundColor Yellow; [void](Read-Host 'กด Enter เพื่อเริ่ม') }

if (-not $esptool) { Stop-Flash 'ไม่พบ esptool ต้องติดตั้ง ESP32 core ก่อน' }
foreach ($f in 'bootloader.bin', 'partitions.bin', 'boot_app0.bin', 'app.bin') {
    if (-not (Test-Path "$bin\$f")) { Stop-Flash "ไม่พบไฟล์ $bin\$f" }
}
if (Get-Process -Name 'electron', 'Arduino IDE' -ErrorAction SilentlyContinue) {
    Stop-Flash 'ปิด Macro Control Center และ Arduino IDE ก่อน แล้วรันใหม่'
}
$ports = [IO.Ports.SerialPort]::GetPortNames()
if ($ports -notcontains $Port) { Stop-Flash "ไม่พบบอร์ดที่ $Port (พอร์ตที่มี: $($ports -join ', '))" }

# 0 = ลองเชื่อมต่อไปเรื่อยๆ จนกว่าจะกดปุ่ม
$common = '--chip', 'esp32', '--port', $Port, '--baud', '460800', '--connect-attempts', '0', '--before', 'default-reset'

if ($SkipBackup) {
    Write-Host 'ข้ามการสำรอง'
} elseif (Test-Path $backup) {
    Write-Host "มีไฟล์สำรองของบอร์ดอยู่แล้ว ข้ามไปแฟลชเวอร์ชัน $Version"
} else {
    Wait-Button 'ขั้นที่ 1/2 สำรองของเดิม: กดปุ่ม FLASH/BOOT ค้างไว้ พอเห็น % วิ่งแล้วปล่อยได้ (ใช้เวลาราว 2 นาที)'
    $part = "$backup.part"
    & $esptool @common --after no-reset read-flash 0 ALL $part
    if ($LASTEXITCODE -ne 0) { Stop-Flash 'สำรองไม่สำเร็จ ยังไม่มีอะไรถูกเขียนลงบอร์ด' }
    $b = [IO.File]::ReadAllBytes($part)
    if ($b.Length -lt 4MB -or $b[0x1000] -ne 0xE9 -or $b[0x8000] -ne 0xAA) {
        Stop-Flash "ไฟล์สำรองดูไม่ถูกต้อง ($part) ยังไม่มีอะไรถูกเขียนลงบอร์ด"
    }
    Move-Item $part $backup
    Write-Host "สำรองแล้ว: $backup" -ForegroundColor Green
}

Wait-Button 'ขั้นที่ 2/2 แฟลช: กดปุ่ม FLASH/BOOT ค้างไว้อีกครั้ง พอเห็น Writing แล้วปล่อยได้ ห้ามถอดสาย'
& $esptool @common --after hard-reset write-flash 0x1000 "$bin\bootloader.bin" 0x8000 "$bin\partitions.bin" 0xe000 "$bin\boot_app0.bin" 0x10000 "$bin\app.bin"
if ($LASTEXITCODE -ne 0) { Stop-Flash 'แฟลชไม่สำเร็จ บอร์ดอาจยังเปิดไม่ติด ให้รันคำสั่งเดิมอีกครั้ง' }

Write-Host "`nแฟลชเสร็จแล้ว ปล่อยปุ่มได้ กำลังเช็กว่าบอร์ดตอบกลับ..." -ForegroundColor Green
$answer = $null
$serial = New-Object IO.Ports.SerialPort $Port, 115200
$serial.ReadTimeout = 500
try {
    $serial.Open()
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $hinted = $false
    while (-not $answer -and $clock.Elapsed.TotalSeconds -lt 25) {
        $serial.Write("CMD:INFO`n")
        try { while ($true) { $line = $serial.ReadLine(); if ($line -like 'INFO:*') { $answer = $line.Trim(); break } } } catch [TimeoutException] { }
        if (-not $answer -and -not $hinted -and $clock.Elapsed.TotalSeconds -gt 8) {
            Write-Host 'ยังไม่ตอบ ลองกดปุ่ม EN/RST บนบอร์ดหนึ่งครั้ง (ไม่ใช่ FLASH/BOOT)' -ForegroundColor Yellow
            $hinted = $true
        }
    }
} catch {
    Write-Host "เปิดพอร์ตเพื่อเช็กไม่ได้: $($_.Exception.Message)" -ForegroundColor Yellow
} finally {
    $serial.Dispose()
}
if ($answer -like "*`"$Version`"*") {
    Write-Host "สำเร็จ บอร์ดตอบกลับ: $answer" -ForegroundColor Green
    Write-Host 'ต่อไป: ลบ "Logitech MX Keys Wireless" ออกจาก Bluetooth ของ Windows แล้วจับคู่ใหม่ เพื่อให้ Windows รู้จักเมาส์ของบอร์ด' -ForegroundColor Yellow
} elseif ($answer) { Write-Host "บอร์ดตอบกลับ แต่ไม่ใช่เวอร์ชัน ${Version}: $answer" -ForegroundColor Yellow }
else { Write-Host 'แฟลชแล้วแต่บอร์ดยังไม่ตอบ ให้คัดลอกข้อความในหน้าต่างนี้ส่งให้ Claude' -ForegroundColor Yellow }