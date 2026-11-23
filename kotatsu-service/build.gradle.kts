plugins {
    kotlin("jvm") version "2.2.10"
    application
}

group = "com.hitorido.talos"
version = "0.1.0"

java {
    toolchain.languageVersion.set(JavaLanguageVersion.of(21))
}

dependencies {
    implementation("com.github.clquwu:kotatsu-parsers-redo:c429dceb0a8232dbffe150c6b94ad95fd7ef544a") {
        exclude(group = "org.json", module = "json")
    }
    implementation("com.squareup.okhttp3:okhttp:5.1.0")
    implementation("org.json:json:20250517")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.10.2")
    implementation("com.fasterxml.jackson.module:jackson-module-kotlin:2.18.2")
    implementation("com.microsoft.playwright:playwright:1.58.0")
    testImplementation(kotlin("test-junit5"))
    testImplementation("org.junit.jupiter:junit-jupiter:5.11.4")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

application {
    mainClass.set("com.hitorido.talos.kotatsu.MainKt")
}

tasks.test {
    useJUnitPlatform()
}