package com.example.bori.domain.relay.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.example.bori.domain.board.domain.BoardType;
import com.example.bori.domain.board.domain.CloudBoard;
import com.example.bori.domain.board.domain.CloudBoardRepository;
import com.example.bori.domain.pi.domain.HostPi;
import com.example.bori.domain.pi.domain.HostPiRepository;
import com.example.bori.domain.relay.message.RelayPayloads.BoardInfo;
import com.example.bori.domain.relay.message.RelayPayloads.BoardReport;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class RelayBoardServiceTest {

    private static final String SERIAL = "066FFF575285514867145826";
    private static final BoardInfo F469 = new BoardInfo("stm32f469i_disco", "STM32F469NI", "tflm_runtime", "BTF1", 1_572_864L);

    private final HostPiRepository hostPiRepository = mock(HostPiRepository.class);
    private final CloudBoardRepository cloudBoardRepository = mock(CloudBoardRepository.class);
    private final RelayBoardService service = new RelayBoardService(hostPiRepository, cloudBoardRepository);
    private final HostPi pi = new HostPi("mySystem", "10000000a1b2c3d4", "hash");
    private CloudBoard board;

    @BeforeEach
    void setUp() {
        board = new CloudBoard(pi, "STM32F469I-DISCO", "Cortex-M4", BoardType.MCU, "host", 100, SERIAL, "USB-1", true, List.of());
        when(hostPiRepository.findById(anyLong())).thenReturn(Optional.of(pi));
        when(hostPiRepository.getReferenceById(anyLong())).thenReturn(pi);
        when(cloudBoardRepository.findAllBySerialCodeInAndDeletedAtIsNull(any())).thenReturn(List.of(board));
        when(cloudBoardRepository.findAllByPiIdAndDeletedAtIsNull(anyLong())).thenReturn(List.of(board));
        when(cloudBoardRepository.findBySerialCodeAndDeletedAtIsNull(SERIAL)).thenReturn(Optional.of(board));
    }

    @Test
    void hello의_보드_사양을_저장한다() {
        service.handleHello(1L, "10000000a1b2c3d4", List.of(new BoardReport(SERIAL, "USB-2", F469)));

        assertThat(board.isOnline()).isTrue();
        assertThat(board.getUsbSlot()).isEqualTo("USB-2");
        assertThat(board.getReportedBoardId()).isEqualTo("stm32f469i_disco");
        assertThat(board.getReportedModelFormat()).isEqualTo("BTF1");
        assertThat(board.getReportedModelRegionBytes()).isEqualTo(1_572_864L);
    }

    @Test
    void 사양이_없는_보고는_전에_받은_사양을_둔다() {
        service.attach(1L, SERIAL, "USB-1", F469);
        service.attach(1L, SERIAL, "USB-3", null);

        assertThat(board.getUsbSlot()).isEqualTo("USB-3");
        assertThat(board.getReportedChip()).isEqualTo("STM32F469NI");
    }

    @Test
    void 예전_L2처럼_사양을_안_보내면_비어_있다() {
        service.handleHello(1L, "10000000a1b2c3d4", List.of(new BoardReport(SERIAL, "USB-1", null)));

        assertThat(board.isOnline()).isTrue();
        assertThat(board.hasReportedInfo()).isFalse();
    }
}
