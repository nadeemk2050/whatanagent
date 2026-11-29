plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

import java.util.Properties

// Release signing. The keystore lives OUTSIDE this repo (C:/app2026/quran-keystore/)
// and the credentials file is gitignored. Without it the release build stays
// unsigned; debug builds are unaffected.
val quranSigning = Properties().apply {
    val f = rootProject.file("quran-keystore.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

// Quran Juzz — an offline mushaf reader. The 29 Juzz PDFs live in assets and are
// read with the platform PdfRenderer, so the app needs no network permission and
// no third-party PDF engine.
android {
    namespace = "com.emarkaz.quran"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.emarkaz.quran"
        minSdk = 24
        targetSdk = 34
        versionCode = 5
        versionName = "1.1.2"
    }

    signingConfigs {
        if (quranSigning.isNotEmpty()) {
            create("release") {
                storeFile = file(quranSigning.getProperty("storeFile"))
                storePassword = quranSigning.getProperty("storePassword")
                keyAlias = quranSigning.getProperty("keyAlias")
                keyPassword = quranSigning.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (quranSigning.isNotEmpty()) {
                signingConfig = signingConfigs.getByName("release")
            }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug { }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
    }

    composeOptions {
        kotlinCompilerExtensionVersion = "1.5.14"
    }

    // Keep the PDFs stored, not deflated, so assets.openFd() works and the reader
    // does not have to copy 32 MB into app storage before the first page.
    androidResources {
        noCompress += "pdf"
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2024.09.00")
    implementation(composeBom)
    androidTestImplementation(composeBom)

    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.activity:activity-compose:1.9.2")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.6")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.6")

    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")

    implementation("androidx.datastore:datastore-preferences:1.1.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")

    debugImplementation("androidx.compose.ui:ui-tooling")
}
