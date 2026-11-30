package com.example.bori.global.github;

import com.example.bori.global.error.BusinessException;
import com.example.bori.global.error.ErrorCode;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

// https://github.com/{owner}/{repo} 또는 https://github.com/{owner}/{repo}/tree/{ref}/{path} 를 받는다.
// 끝의 .git(저장소 루트만), / 는 허용한다. ref는 슬래시 없는 브랜치·태그 이름만 받는다.
// ref가 null이면 기본 브랜치, path가 ""이면 저장소 최상위다 (규격 §6).
public record GithubRepoUrl(String owner, String repo, String ref, String path) {

    private static final String BASE = "^https://github\\.com/([A-Za-z0-9-]{1,39})/([A-Za-z0-9._-]{1,100}?)";
    private static final Pattern ROOT = Pattern.compile(BASE + "(?:\\.git)?/?$");
    private static final Pattern TREE = Pattern.compile(BASE + "/tree/([A-Za-z0-9._-]{1,100})((?:/[A-Za-z0-9._-]{1,100})*)/?$");

    public static GithubRepoUrl parse(String url) {
        if (url == null) {
            throw invalid();
        }
        String trimmed = url.trim();
        Matcher root = ROOT.matcher(trimmed);
        if (root.matches()) {
            return of(root.group(1), root.group(2), null, "");
        }
        Matcher tree = TREE.matcher(trimmed);
        if (tree.matches()) {
            String path = tree.group(4).isEmpty() ? "" : tree.group(4).substring(1);
            return of(tree.group(1), tree.group(2), tree.group(3), path);
        }
        throw invalid();
    }

    private static GithubRepoUrl of(String owner, String repo, String ref, String path) {
        if (isDotSegment(repo) || (ref != null && isDotSegment(ref))) {
            throw invalid();
        }
        for (String segment : path.isEmpty() ? new String[0] : path.split("/")) {
            if (isDotSegment(segment)) {
                throw invalid();
            }
        }
        return new GithubRepoUrl(owner, repo, ref, path);
    }

    private static boolean isDotSegment(String s) {
        return s.equals(".") || s.equals("..");
    }

    private static BusinessException invalid() {
        return new BusinessException(ErrorCode.INVALID_GITHUB_URL);
    }

    public String canonical() {
        String base = "https://github.com/" + owner + "/" + repo;
        if (ref == null) {
            return base;
        }
        return base + "/tree/" + ref + (path.isEmpty() ? "" : "/" + path);
    }

    // codeload zip 주소에 들어갈 ref. 기본 브랜치는 HEAD.
    public String zipRef() {
        return ref == null ? "HEAD" : ref;
    }
}
