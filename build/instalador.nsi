; Instalador do CapyGit para Windows. Traz dentro o instalador do Tauri e o roda em modo
; silencioso, depois de tirar as instalações antigas:
;   - a versão Electron (até a 0.18), que se atualiza baixando este mesmo arquivo;
;   - a "CapyGit Rust" (0.17 e 0.18), que agora se chama só CapyGit.
; Repositórios, preferências e senhas ficam na pasta de configuração e no cofre do sistema, que
; nenhum dos desinstaladores apaga: tudo continua como estava.
;
; É também o arquivo da atualização automática: com --updated (com ou sem /S) não mostra nada;
; com --force-run, abre o CapyGit no fim.
;
; makensis /DVERSAO=0.19.0 /DSETUP=... /DSAIDA=... /DICONE=...

Unicode true
RequestExecutionLevel user
SetCompressor /SOLID lzma

!include MUI2.nsh
!include LogicLib.nsh
!include FileFunc.nsh

; Onde o instalador do Tauri põe o CapyGit (por usuário, sem pedir administrador).
!define CAPYGIT_EXE "$LOCALAPPDATA\CapyGit\capygit.exe"
!define UNINSTALL_KEYS "Software\Microsoft\Windows\CurrentVersion\Uninstall"
; Como o instalador da antiga versão Electron (electron-builder) chama o desinstalador dela.
!define ELECTRON_UNINSTALLER "Uninstall CapyGit.exe"

Name "CapyGit ${VERSAO}"
OutFile "${SAIDA}"
BrandingText "CapyGit ${VERSAO}"

!define MUI_ICON "${ICONE}"
!define MUI_ABORTWARNING

Var Atualizacao
Var AbrirNoFim

!insertmacro MUI_PAGE_INSTFILES
; Na atualização, fecha sozinho no fim (o app abre pelo --force-run).
!define MUI_PAGE_CUSTOMFUNCTION_PRE PularNaAtualizacao
!define MUI_FINISHPAGE_RUN "${CAPYGIT_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Abrir o CapyGit"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_LANGUAGE "PortugueseBR"

Function .onInit
  StrCpy $Atualizacao "nao"
  StrCpy $AbrirNoFim "nao"
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "--updated" $R1
  ${IfNot} ${Errors}
    StrCpy $Atualizacao "sim"
  ${EndIf}
  ClearErrors
  ${GetOptions} $R0 "--force-run" $R1
  ${IfNot} ${Errors}
    StrCpy $AbrirNoFim "sim"
  ${EndIf}
FunctionEnd

; Roda um desinstalador NSIS em silêncio e espera ele terminar ($0 = pasta da instalação,
; $1 = nome do desinstalador, $2 = argumentos). Com _?= ele não se copia para outro lugar, então
; o ExecWait espera de verdade; depois sobram só ele e a pasta, que saem aqui.
Function Desinstalar
  DetailPrint "Removendo $0…"
  ExecWait '"$0\$1" $2 _?=$0' $3
  ${If} $3 == 0
    Delete "$0\$1"
    RMDir "$0"
  ${Else}
    DetailPrint "O desinstalador de $0 terminou com o código $3."
  ${EndIf}
FunctionEnd

; A versão Electron pode ter sido instalada em qualquer pasta: procura entre os aplicativos
; instalados do usuário a que tem o desinstalador dela.
Function DesinstalarElectron
  StrCpy $4 0
  ${Do}
    EnumRegKey $5 HKCU "${UNINSTALL_KEYS}" $4
    ${If} $5 == ""
      ${Break}
    ${EndIf}
    IntOp $4 $4 + 1
    ReadRegStr $6 HKCU "${UNINSTALL_KEYS}\$5" "InstallLocation"
    ${If} $6 != ""
    ${AndIf} ${FileExists} "$6\${ELECTRON_UNINSTALLER}"
      StrCpy $0 $6
      StrCpy $1 "${ELECTRON_UNINSTALLER}"
      StrCpy $2 "/S /currentuser"
      Call Desinstalar
      ; A chave saiu da lista: a próxima ficou com o mesmo número.
      IntOp $4 $4 - 1
    ${EndIf}
  ${Loop}
  ; Pasta padrão, caso o registro não tenha o caminho.
  ${If} ${FileExists} "$LOCALAPPDATA\Programs\CapyGit\${ELECTRON_UNINSTALLER}"
    StrCpy $0 "$LOCALAPPDATA\Programs\CapyGit"
    StrCpy $1 "${ELECTRON_UNINSTALLER}"
    StrCpy $2 "/S /currentuser"
    Call Desinstalar
  ${EndIf}
FunctionEnd

Function DesinstalarCapyGitRust
  ReadRegStr $0 HKCU "${UNINSTALL_KEYS}\CapyGit Rust" "InstallLocation"
  ${If} $0 == ""
    StrCpy $0 "$LOCALAPPDATA\CapyGit Rust"
  ${EndIf}
  ; O registro pode ter o caminho entre aspas.
  StrCpy $1 $0 1
  ${If} $1 == '"'
    StrCpy $0 $0 -1 1
  ${EndIf}
  ${If} ${FileExists} "$0\uninstall.exe"
    StrCpy $1 "uninstall.exe"
    StrCpy $2 "/S"
    Call Desinstalar
  ${EndIf}
FunctionEnd

Section "Instalar"
  InitPluginsDir
  File "/oname=$PLUGINSDIR\capygit-setup.exe" "${SETUP}"
  ; Na atualização, o app acabou de fechar: dá tempo de ele soltar os arquivos.
  ${If} $Atualizacao == "sim"
    Sleep 2000
  ${EndIf}

  ; Primeiro as antigas: os atalhos delas também se chamam CapyGit.
  Call DesinstalarElectron
  Call DesinstalarCapyGitRust
  Delete "$APPDATA\capygit-versao.json"

  DetailPrint "Instalando o CapyGit…"
  ExecWait '"$PLUGINSDIR\capygit-setup.exe" /S' $0
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "A instalação do CapyGit falhou (código $0)." /SD IDOK
    Abort
  ${EndIf}

  ${If} $Atualizacao == "sim"
    ${If} $AbrirNoFim == "sim"
      Exec '"${CAPYGIT_EXE}"'
    ${EndIf}
    SetAutoClose true
  ${EndIf}
SectionEnd

Function PularNaAtualizacao
  ${If} $Atualizacao == "sim"
    Abort
  ${EndIf}
FunctionEnd
