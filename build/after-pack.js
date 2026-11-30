// ===== ビルドの後にやること =====
// Apple Silicon のMacは「署名」がないアプリを開けないので、
// 無料の簡易署名（アドホック署名）をつけておく

const { execSync } = require('child_process')
const path = require('path')

exports.default = async function (context) {
  if (context.electronPlatformName !== 'darwin') return
  const appName = context.packager.appInfo.productFilename + '.app'
  const appPath = path.join(context.appOutDir, appName)
  console.log('簡易署名をつけるよ:', appPath)
  execSync(`codesign --force --deep --sign - "${appPath}"`, { stdio: 'inherit' })
}
