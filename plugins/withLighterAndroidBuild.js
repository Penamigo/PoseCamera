const { withGradleProperties } = require('@expo/config-plugins');
const { BuildProperties } = require('@expo/config-plugins/build/android');

// Expo 的默认配置会同时给四种 CPU 架构编译原生代码，并另起 Kotlin 编译守护进程，
// 内存占用很大。在内存紧张的机器上（比如同时开着很多程序的公司电脑），
// 构建会因为申请不到内存而失败，所以把构建压轻：
// 只给真机的 arm64 架构编译原生代码；Kotlin 在 Gradle 进程内编译，不另起守护进程
// （顺带避免它往 AppData 写文件）；限制并行任务数。
// 发布包需要支持其他架构时，把 reactNativeArchitectures 改回四种架构的列表。
const BUILD_PROPERTIES = {
  reactNativeArchitectures: 'arm64-v8a',
  'kotlin.compiler.execution.strategy': 'in-process',
  'org.gradle.workers.max': '4',
  'org.gradle.jvmargs': '-Xmx3072m -XX:MaxMetaspaceSize=768m',
};

const withLighterAndroidBuild = (expoConfig) =>
  withGradleProperties(expoConfig, (mod) => {
    mod.modResults = Object.entries(BUILD_PROPERTIES).reduce(
      (properties, [name, value]) =>
        BuildProperties.updateAndroidBuildProperty(properties, name, value),
      mod.modResults,
    );
    return mod;
  });

module.exports = withLighterAndroidBuild;
