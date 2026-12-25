const { withAppBuildGradle } = require('expo/config-plugins');

const CMAKE_VERSION_BLOCK = `    externalNativeBuild {\n        cmake {\n            version "4.4.5"\n        }\n    }`;
const CMAKE_POLICY_ARG = `        externalNativeBuild {\n            cmake {\n                arguments "-DCMAKE_POLICY_VERSION_MINIMUM=3.5"\n            }\n        }`;

/**
 * Configures :app to use CMake 4.4.5 (Ninja 1.13.0) so Windows builds avoid
 * AGP's default CMake 3.22.1 / Ninja 1.10.2 MAX_PATH (260-char) failure.
 */
function withWindowsCmake(config, options = {}) {
  const version = options.version || '4.4.5';
  const versionBlock = CMAKE_VERSION_BLOCK.replace('4.4.5', version);

  return withAppBuildGradle(config, (mod) => {
    if (mod.modResults.language !== 'groovy') {
      return mod;
    }

    let contents = mod.modResults.contents;

    if (!contents.includes('CMAKE_POLICY_VERSION_MINIMUM=3.5')) {
      const marker = 'buildConfigField "String", "REACT_NATIVE_RELEASE_LEVEL"';
      const idx = contents.indexOf(marker);
      if (idx !== -1) {
        const lineEnd = contents.indexOf('\n', idx);
        if (lineEnd !== -1) {
          contents =
            contents.slice(0, lineEnd + 1) +
            CMAKE_POLICY_ARG +
            '\n' +
            contents.slice(lineEnd + 1);
        }
      }
    }

    if (!contents.includes(`version "${version}"`)) {
      const anchor = 'androidResources {';
      const idx = contents.indexOf(anchor);
      if (idx !== -1) {
        const closeIdx = contents.indexOf('\n    }', idx);
        if (closeIdx !== -1) {
          const insertPos = closeIdx + '\n    }'.length;
          contents =
            contents.slice(0, insertPos) +
            '\n' +
            versionBlock +
            contents.slice(insertPos);
        }
      }
    }

    mod.modResults.contents = contents;
    return mod;
  });
}

module.exports = withWindowsCmake;
