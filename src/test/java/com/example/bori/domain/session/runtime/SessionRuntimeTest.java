package com.example.bori.domain.session.runtime;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class SessionRuntimeTest {

    private final SessionRuntime runtime = new SessionRuntime(1L, 2L, 3L, 4L, "SN", SessionPhase.DEPLOYING);

    @Test
    void 끝난_단계는_기다리던_안내를_지운다() {
        runtime.updateStep(DeployStep.TRANSFER, StepState.STARTED, "보드가 이전 작업을 마무리하는 중입니다.");
        runtime.updateStep(DeployStep.TRANSFER, StepState.DONE, null);

        assertThat(message(DeployStep.TRANSFER)).isNull();
    }

    @Test
    void 실패_사유는_남긴다() {
        runtime.updateStep(DeployStep.INSTALL, StepState.FAILED, "모델 칸보다 큽니다 (MODEL_OVERSIZE)");
        runtime.updateStep(DeployStep.INSTALL, StepState.FAILED, null);

        assertThat(message(DeployStep.INSTALL)).isEqualTo("모델 칸보다 큽니다 (MODEL_OVERSIZE)");
    }

    private String message(DeployStep step) {
        return runtime.stepViews().stream()
                .filter(view -> view.step().equals(step.getWire()))
                .findFirst()
                .orElseThrow()
                .message();
    }
}
