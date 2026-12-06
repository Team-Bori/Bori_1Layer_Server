package com.example.bori.domain.session.relay;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.RETURNS_DEEP_STUBS;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.example.bori.domain.relay.handler.InvalidRelayPayloadException;
import com.example.bori.domain.relay.handler.RelayPayloadReader;
import com.example.bori.domain.relay.message.RelayEnvelope;
import com.example.bori.domain.relay.message.RelayErrorCode;
import com.example.bori.domain.relay.message.RelayMessageType;
import com.example.bori.domain.relay.socket.RelayConnection;
import com.example.bori.domain.session.deploy.DeployService;
import com.example.bori.domain.session.domain.BoardSession;
import com.example.bori.domain.session.domain.BoardSessionRepository;
import com.example.bori.domain.session.runtime.DeployStep;
import com.example.bori.domain.session.runtime.SessionPhase;
import com.example.bori.domain.session.runtime.SessionRuntime;
import com.example.bori.domain.session.runtime.SessionRuntimeRegistry;
import com.example.bori.domain.session.runtime.StepState;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.support.TransactionCallback;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

class DeployProgressHandlerTest {

    private static final long PI_ID = 1L;
    private static final long SESSION_ID = 8L;

    private final ObjectMapper objectMapper = JsonMapper.builder().build();
    private final SessionRuntimeRegistry runtimeRegistry = new SessionRuntimeRegistry();
    private final DeployService deployService = mock(DeployService.class);
    private final BoardSessionRepository boardSessionRepository = mock(BoardSessionRepository.class);
    private final TransactionTemplate transactionTemplate = mock(TransactionTemplate.class);
    private final RelayConnection connection = mock(RelayConnection.class);
    private DeployProgressHandler handler;

    @BeforeEach
    void setUp() {
        when(connection.getPiId()).thenReturn(PI_ID);
        when(transactionTemplate.execute(any())).thenAnswer(inv ->
                inv.<TransactionCallback<?>>getArgument(0).doInTransaction(null));
        handler = new DeployProgressHandler(new RelayPayloadReader(objectMapper), runtimeRegistry, deployService,
                boardSessionRepository, transactionTemplate);
    }

    @Test
    void 진행_중_세션은_화면에_전달한다() {
        SessionRuntime runtime = new SessionRuntime(SESSION_ID, 3L, PI_ID, 2L, "SN", SessionPhase.DEPLOYING);
        runtimeRegistry.put(runtime);

        handler.handle(connection, progress("install", "done"));

        verify(deployService).onProgress(runtime, DeployStep.INSTALL, StepState.DONE, null);
    }

    @Test
    void 설치_중_끝낸_세션의_늦은_진행은_조용히_버린다() {
        session(false, PI_ID);

        assertThatCode(() -> handler.handle(connection, progress("install", "done"))).doesNotThrowAnyException();

        verify(deployService, never()).onProgress(any(), any(), any(), any());
    }

    @Test
    void 모르는_세션은_SESSION_NOT_FOUND() {
        when(boardSessionRepository.findWithBoard(anyLong())).thenReturn(Optional.empty());

        assertThatThrownBy(() -> handler.handle(connection, progress("install", "done")))
                .isInstanceOf(InvalidRelayPayloadException.class)
                .extracting("code").isEqualTo(RelayErrorCode.SESSION_NOT_FOUND);
    }

    @Test
    void 다른_파이의_끝난_세션은_SESSION_NOT_FOUND() {
        session(false, 99L);

        assertThatThrownBy(() -> handler.handle(connection, progress("run", "done")))
                .isInstanceOf(InvalidRelayPayloadException.class)
                .extracting("code").isEqualTo(RelayErrorCode.SESSION_NOT_FOUND);
    }

    @Test
    void 런타임_없이_아직_진행_중인_세션은_SESSION_NOT_FOUND() {
        session(true, PI_ID);

        assertThatThrownBy(() -> handler.handle(connection, progress("run", "done")))
                .isInstanceOf(InvalidRelayPayloadException.class)
                .extracting("code").isEqualTo(RelayErrorCode.SESSION_NOT_FOUND);
    }

    private void session(boolean active, long piId) {
        BoardSession bs = mock(BoardSession.class, RETURNS_DEEP_STUBS);
        when(bs.isActive()).thenReturn(active);
        when(bs.getCloudBoard().getPi().getId()).thenReturn(piId);
        when(boardSessionRepository.findWithBoard(SESSION_ID)).thenReturn(Optional.of(bs));
    }

    private RelayEnvelope progress(String step, String state) {
        return RelayEnvelope.of(RelayMessageType.DEPLOY_PROGRESS, null, objectMapper.readTree(
                "{\"sessionId\":" + SESSION_ID + ",\"step\":\"" + step + "\",\"state\":\"" + state + "\",\"message\":null}"));
    }
}
