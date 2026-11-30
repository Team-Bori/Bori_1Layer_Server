-- L2는 usb_slot에 /dev/serial/by-path/... 같은 장치 경로를 보고할 수 있어 32자로는 모자란다.
ALTER TABLE cloud_board ALTER COLUMN usb_slot TYPE VARCHAR(255);
