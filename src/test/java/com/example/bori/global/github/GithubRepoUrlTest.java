package com.example.bori.global.github;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.example.bori.global.error.BusinessException;
import org.junit.jupiter.api.Test;

class GithubRepoUrlTest {

    @Test
    void 저장소_루트() {
        GithubRepoUrl url = GithubRepoUrl.parse("https://github.com/Team-Bori/Bori_ESP32.git/");
        assertThat(url.ref()).isNull();
        assertThat(url.path()).isEmpty();
        assertThat(url.zipRef()).isEqualTo("HEAD");
        assertThat(url.canonical()).isEqualTo("https://github.com/Team-Bori/Bori_ESP32");
    }

    @Test
    void 하위_폴더() {
        GithubRepoUrl url = GithubRepoUrl.parse("https://github.com/Team-Bori/Bori_ESP32/tree/main/models/person_detection_int8/");
        assertThat(url.repo()).isEqualTo("Bori_ESP32");
        assertThat(url.ref()).isEqualTo("main");
        assertThat(url.path()).isEqualTo("models/person_detection_int8");
        assertThat(url.zipRef()).isEqualTo("main");
        assertThat(url.canonical()).isEqualTo("https://github.com/Team-Bori/Bori_ESP32/tree/main/models/person_detection_int8");
    }

    @Test
    void 브랜치만() {
        GithubRepoUrl url = GithubRepoUrl.parse("https://github.com/o/r/tree/dev");
        assertThat(url.ref()).isEqualTo("dev");
        assertThat(url.path()).isEmpty();
        assertThat(url.canonical()).isEqualTo("https://github.com/o/r/tree/dev");
    }

    @Test
    void 잘못된_주소() {
        for (String bad : new String[] {
                "https://github.com/o/r/tree/main/../x",
                "https://github.com/o/r/tree/../x",
                "https://github.com/o/r/blob/main/x",
                "http://github.com/o/r",
                "https://github.com/o"}) {
            assertThatThrownBy(() -> GithubRepoUrl.parse(bad)).as(bad).isInstanceOf(BusinessException.class);
        }
    }

    @Test
    void 거절_문구는_받는_두_형식을_알려준다() {
        // 학생이 bori.yaml 파일 링크(blob)를 넣었을 때 폴더 링크도 된다는 걸 알 수 있어야 한다
        assertThatThrownBy(() -> GithubRepoUrl.parse("https://github.com/o/r/blob/main/models/x/bori.yaml"))
                .isInstanceOf(BusinessException.class)
                .hasMessageContaining("https://github.com/계정/저장소/tree/브랜치/폴더")
                .hasMessageContaining("파일 링크");
    }
}
