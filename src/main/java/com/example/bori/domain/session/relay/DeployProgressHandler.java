package com.example.bori.domain.session.relay;

import com.example.bori.domain.relay.handler.InvalidRelayPayloadException;
import com.example.bori.domain.relay.handler.RelayMessageHandler;
import com.example.bori.domain.relay.handler.RelayPayloadReader;
import com.example.bori.domain.relay.message.RelayEnvelope;
import com.example.bori.domain.relay.message.RelayErrorCode;
import com.example.bori.domain.relay.message.RelayMessageType;
import com.example.bori.domain.relay.socket.RelayConnection;
import com.example.bori.domain.session.deploy.DeployService;
import com.example.bori.domain.session.domain.BoardSessionRepository;
import com.example.bori.domain.session.runtime.DeployStep;
import com.example.bori.domain.session.runtime.SessionRuntime;
import com.example.bori.domain.session.runtime.SessionRuntimeRegistry;
import com.example.bori.domain.session.runtime.StepState;
import java.util.Optional;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

@Component
@RequiredArgsConstructor
public class DeployProgressHandler implements RelayMessageHandler {

    private final RelayPayloadReader reader;
    private final SessionRuntimeRegistry runtimeRegistry;
    private final DeployService deployService;
    private final BoardSessionRepository boardSessionRepository;
    private final TransactionTemplate transactionTemplate;

    @Override
    public String type() {
        return RelayMessageType.DEPLOY_PROGRESS;
    }

    @Override
    public void handle(RelayConnection connection, RelayEnvelope envelope) {
        SessionRelayPayloads.DeployProgress p = reader.read(envelope, SessionRelayPayloads.DeployProgress.class);
        DeployStep step = DeployStep.fromWire(p.step());
        StepState state = StepState.fromWire(p.state());
        if (p.sessionId() == null || step == null || step == DeployStep.FETCH || state == null) {
            throw new InvalidRelayPayloadException("sessionId, step(transfer|install|run), state(started|done|failed) are required");
        }
        Optional<SessionRuntime> runtime = runtimeRegistry.get(p.sessionId())
                .filter(rt -> rt.getPiId().equals(connection.getPiId()));
        if (runtime.isEmpty()) {
            // 설치 도중 끝낸 세션은 L2가 쓰기를 마친 뒤에야 남은 단계를 보고한다. 이미 끝난 세션이면 조용히 버린다.
            if (isEndedSessionOf(connection.getPiId(), p.sessionId())) {
                return;
            }
            throw new InvalidRelayPayloadException(RelayErrorCode.SESSION_NOT_FOUND, String.valueOf(p.sessionId()));
        }
        deployService.onProgress(runtime.get(), step, state, p.message());
    }

    private boolean isEndedSessionOf(Long piId, Long sessionId) {
        return Boolean.TRUE.equals(transactionTemplate.execute(status -> boardSessionRepository.findWithBoard(sessionId)
                .map(bs -> !bs.isActive() && bs.getCloudBoard().getPi().getId().equals(piId))
                .orElse(false)));
    }
}
