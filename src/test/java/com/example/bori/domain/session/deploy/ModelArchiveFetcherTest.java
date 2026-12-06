package com.example.bori.domain.session.deploy;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.example.bori.domain.session.deploy.ModelArchiveFetcher.FetchedArchive;
import com.example.bori.global.github.GithubRepoUrl;
import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.util.Random;
import java.nio.file.Files;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

// GitHub codeload 대신 로컬 서버가 저장소 zip을 준다.
class ModelArchiveFetcherTest {

    private static final int KB = 1024;
    private static final int MB = 1024 * 1024;

    private HttpServer server;
    private ModelArchiveFetcher fetcher;
    private byte[] zip;

    @BeforeEach
    void setUp() throws IOException {
        // 모델 폴더는 작고(30 KB), 같은 저장소의 다른 폴더가 크다(3 MB)
        zip = zip(
                entry("models/small/bori.yaml", "format: tflite-micro\nfirmware: default_model.bin\n".getBytes()),
                entry("models/small/default_model.bin", random(30 * KB)),
                entry("data/big.bin", random(3 * MB)));
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            boolean known = exchange.getRequestURI().getPath().startsWith("/owner/repo/zip/");
            exchange.sendResponseHeaders(known ? 200 : 404, known ? zip.length : -1);
            if (known) {
                exchange.getResponseBody().write(zip);
            }
            exchange.close();
        });
        server.start();
        fetcher = new ModelArchiveFetcher("http://127.0.0.1:" + server.getAddress().getPort());
    }

    @AfterEach
    void tearDown() {
        server.stop(0);
    }

    @Test
    void 링크가_가리키는_폴더의_크기를_잰다() throws Exception {
        FetchedArchive archive = fetcher.fetch(GithubRepoUrl.parse("https://github.com/owner/repo/tree/main/models/small"), 100);
        try {
            assertThat(archive.folderBytes()).isBetween(30L * KB, 31L * KB);
            assertThat(archive.folderMbCeil()).isEqualTo(1);
            // 받은 zip(저장소 전체)은 폴더보다 크다
            assertThat(archive.sizeBytes()).isGreaterThan(archive.folderBytes());
        } finally {
            Files.deleteIfExists(archive.path());
        }
    }

    @Test
    void 저장소_링크면_저장소_전체가_폴더다() throws Exception {
        zip = zip(entry("bori.yaml", "firmware: m.bin\n".getBytes()), entry("m.bin", random(2 * MB)));
        FetchedArchive archive = fetcher.fetch(GithubRepoUrl.parse("https://github.com/owner/repo"), 100);
        try {
            assertThat(archive.folderBytes()).isGreaterThan(2L * MB);
            assertThat(archive.folderMbCeil()).isEqualTo(3);
        } finally {
            Files.deleteIfExists(archive.path());
        }
    }

    @Test
    void bori_yaml의_형식을_읽는다() throws Exception {
        FetchedArchive archive = fetcher.fetch(GithubRepoUrl.parse("https://github.com/owner/repo/tree/main/models/small"), 100);
        try {
            assertThat(archive.format()).isEqualTo("tflite-micro");
        } finally {
            Files.deleteIfExists(archive.path());
        }
    }

    @Test
    void 형식_줄이_없거나_주석이_붙어도_읽는다() throws Exception {
        zip = zip(entry("a/bori.yaml", "# 설명\nformat:   onnx   # 모델 형식\nmodel: m.onnx\n".getBytes()),
                entry("b/bori.yaml", "firmware: m.bin\n".getBytes()));
        FetchedArchive withFormat = fetcher.fetch(GithubRepoUrl.parse("https://github.com/owner/repo/tree/main/a"), 100);
        FetchedArchive without = fetcher.fetch(GithubRepoUrl.parse("https://github.com/owner/repo/tree/main/b"), 100);
        try {
            assertThat(withFormat.format()).isEqualTo("onnx");
            assertThat(without.format()).isNull();
        } finally {
            Files.deleteIfExists(withFormat.path());
            Files.deleteIfExists(without.path());
        }
    }

    @Test
    void 받는_상한을_넘으면_받지_않는다() {
        assertThatThrownBy(() -> fetcher.fetch(GithubRepoUrl.parse("https://github.com/owner/repo/tree/main/models/small"), 1))
                .isInstanceOf(DeployFailure.class)
                .hasMessageContaining("1 MB");
    }

    @Test
    void 폴더에_bori_yaml이_없으면_실패한다() {
        assertThatThrownBy(() -> fetcher.fetch(GithubRepoUrl.parse("https://github.com/owner/repo/tree/main/data"), 100))
                .isInstanceOf(DeployFailure.class)
                .hasMessageContaining("data 폴더에 bori.yaml이 없습니다");
    }

    // 0으로 채우면 zip이 거의 0으로 줄어서 받는 크기와 폴더 크기를 구분할 수 없다
    private static byte[] random(int size) {
        byte[] body = new byte[size];
        new Random(size).nextBytes(body);
        return body;
    }

    private static byte[][] entry(String name, byte[] body) {
        return new byte[][] {name.getBytes(), body};
    }

    // codeload처럼 {repo}-{ref}/ 최상위 폴더 아래에 파일을 둔다
    private static byte[] zip(byte[][]... entries) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (ZipOutputStream out = new ZipOutputStream(bytes)) {
            for (byte[][] e : entries) {
                out.putNextEntry(new ZipEntry("repo-main/" + new String(e[0])));
                out.write(e[1]);
                out.closeEntry();
            }
        }
        return bytes.toByteArray();
    }
}
