package com.example.bori.global.config;

import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.ViewControllerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

// 시연 화면(static/demo)을 /demo 주소로 바로 열 수 있게 한다.
@Configuration
public class DemoPageConfig implements WebMvcConfigurer {

    @Override
    public void addViewControllers(ViewControllerRegistry registry) {
        registry.addRedirectViewController("/demo", "/demo/index.html");
        registry.addRedirectViewController("/demo/", "/demo/index.html");
    }
}
