import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const output = resolve('.build-cache/installer');
mkdirSync(output, { recursive: true });
const cover = await loadImage('docs/images/cover.webp');
const canvas = createCanvas(cover.width, cover.height);
canvas.getContext('2d').drawImage(cover, 0, 0);
writeFileSync(join(output, 'cover.png'), canvas.toBuffer('image/png'));

const locate = join(process.env['ProgramFiles(x86)'], 'Microsoft Visual Studio/Installer/vswhere.exe');
const tools = execFileSync(locate, ['-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
  '-find', 'VC/Auxiliary/Build/vcvars32.bat', '-utf8'], { encoding: 'utf8' }).trim();
if (!tools || !existsSync(tools)) throw Error('请安装 Visual Studio 的 C++ 桌面开发工具和 Windows SDK。');
execFileSync(process.env.ComSpec, ['/d', '/c', 'call "' + tools + '" >nul && cl /nologo /std:c++17 /EHsc /MT /O2 /LD /utf-8 /W4 ' +
  '/DUNICODE /D_UNICODE ../../scripts/installer-ui.cpp /link /OUT:RoomSetup.dll user32.lib gdi32.lib gdiplus.lib comctl32.lib'],
{ cwd: output, stdio: 'inherit', windowsHide: true, windowsVerbatimArguments: true });
