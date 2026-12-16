-- MCU(ESP32)는 추론 한 번이 수십 µs라 fps = 1,000,000 / µs 가 만 단위를 넘고, 지연은 1ms 미만이다.
ALTER TABLE metric_sample ALTER COLUMN fps TYPE DECIMAL(10, 2);
ALTER TABLE metric_sample ALTER COLUMN latency_ms TYPE DECIMAL(10, 3);
ALTER TABLE board_model_stat ALTER COLUMN avg_fps TYPE DECIMAL(10, 2);
