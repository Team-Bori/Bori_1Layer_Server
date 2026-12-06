-- L2가 보드에 물어 알아낸 사양 (hello / board_attached 의 info). 보고받기 전에는 비어 있다.
ALTER TABLE cloud_board ADD COLUMN reported_board_id VARCHAR(64);
ALTER TABLE cloud_board ADD COLUMN reported_chip VARCHAR(64);
ALTER TABLE cloud_board ADD COLUMN reported_firmware VARCHAR(64);
ALTER TABLE cloud_board ADD COLUMN reported_model_format VARCHAR(30);
ALTER TABLE cloud_board ADD COLUMN reported_model_region_bytes BIGINT;
