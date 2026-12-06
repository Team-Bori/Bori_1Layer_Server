package com.example.bori.domain.session.controller.dto;

import jakarta.validation.constraints.Size;

// 검증 모델이면 aiModelId만, 자체 학습 모델이면 githubUrl만.
// 형식과 크기는 서버가 링크의 폴더를 받아 bori.yaml에서 읽고 직접 잰다.
// modelFormat·sizeMb는 예전 화면 호환으로 받기만 한다 (bori.yaml에 format이 없을 때만 modelFormat을 쓴다).
public record SessionStartRequest(
        Long aiModelId,

        @Size(max = 500, message = "GitHub 링크는 500자 이하여야 합니다.")
        String githubUrl,

        @Size(max = 30, message = "모델 형식은 30자 이하여야 합니다.")
        String modelFormat,

        Integer sizeMb
) {

    public boolean isVerified() {
        return aiModelId != null && githubUrl == null;
    }

    public boolean isUpload() {
        return aiModelId == null && githubUrl != null && !githubUrl.isBlank();
    }
}
