; Instalador único do CapyGit para Windows: a pessoa escolhe a versão Electron, a Rust ou as
; duas (e, com as duas, qual abre por padrão). Ele traz os instaladores de cada versão dentro e
; roda os escolhidos em modo silencioso; cada versão aparece separada em "Aplicativos
; instalados". A atualização automática da versão Electron continua usando o instalador dela.
;
; makensis /DVERSAO=0.17.0 /DELECTRON_SETUP=... /DRUST_SETUP=... /DSAIDA=... /DICONE=...

Unicode true
RequestExecutionLevel user
SetCompressor /SOLID lzma

!include MUI2.nsh
!include nsDialogs.nsh
!include LogicLib.nsh

Name "CapyGit ${VERSAO}"
OutFile "${SAIDA}"
BrandingText "CapyGit ${VERSAO}"

!define MUI_ICON "${ICONE}"
!define MUI_ABORTWARNING

Var Dialog
Var OpcaoElectron
Var OpcaoRust
Var OpcaoDuas
Var PadraoElectron
Var PadraoRust
Var Escolha
Var Padrao

Page custom PaginaEscolha PaginaEscolhaSair
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Abrir o CapyGit"
!define MUI_FINISHPAGE_RUN_FUNCTION AbrirPadrao
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_LANGUAGE "PortugueseBR"

Function .onInit
  StrCpy $Escolha "duas"
  StrCpy $Padrao "electron"
FunctionEnd

Function AtualizarPadrao
  ${NSD_GetState} $OpcaoDuas $0
  ${If} $0 == ${BST_CHECKED}
    EnableWindow $PadraoElectron 1
    EnableWindow $PadraoRust 1
  ${Else}
    EnableWindow $PadraoElectron 0
    EnableWindow $PadraoRust 0
  ${EndIf}
FunctionEnd

Function PaginaEscolha
  !insertmacro MUI_HEADER_TEXT "Qual versão instalar?" "As duas têm a mesma interface; muda só o que roda por baixo."
  nsDialogs::Create 1018
  Pop $Dialog
  ${If} $Dialog == error
    Abort
  ${EndIf}

  ${NSD_CreateRadioButton} 0 0 100% 12u "Electron: a versão de sempre, com atualização automática"
  Pop $OpcaoElectron
  ${NSD_OnClick} $OpcaoElectron AtualizarPadrao
  ${NSD_CreateRadioButton} 0 16u 100% 12u "Rust: mais leve (menos memória e espaço em disco)"
  Pop $OpcaoRust
  ${NSD_OnClick} $OpcaoRust AtualizarPadrao
  ${NSD_CreateRadioButton} 0 32u 100% 12u "As duas"
  Pop $OpcaoDuas
  ${NSD_OnClick} $OpcaoDuas AtualizarPadrao

  ${NSD_CreateLabel} 12u 52u 100% 12u "Com as duas, qual abre por padrão:"
  Pop $0
  ${NSD_CreateRadioButton} 24u 66u 100% 12u "Electron"
  Pop $PadraoElectron
  ${NSD_AddStyle} $PadraoElectron ${WS_GROUP}
  ${NSD_CreateRadioButton} 24u 80u 100% 12u "Rust"
  Pop $PadraoRust

  ${NSD_CreateLabel} 0 104u 100% 24u "Dá para trocar a versão padrão depois, pelo botão ao lado da versão na barra de status do CapyGit."
  Pop $0

  ${If} $Escolha == "electron"
    ${NSD_Check} $OpcaoElectron
  ${ElseIf} $Escolha == "rust"
    ${NSD_Check} $OpcaoRust
  ${Else}
    ${NSD_Check} $OpcaoDuas
  ${EndIf}
  ${If} $Padrao == "rust"
    ${NSD_Check} $PadraoRust
  ${Else}
    ${NSD_Check} $PadraoElectron
  ${EndIf}
  Call AtualizarPadrao
  nsDialogs::Show
FunctionEnd

Function PaginaEscolhaSair
  ${NSD_GetState} $OpcaoElectron $0
  ${NSD_GetState} $OpcaoRust $1
  ${If} $0 == ${BST_CHECKED}
    StrCpy $Escolha "electron"
    StrCpy $Padrao "electron"
  ${ElseIf} $1 == ${BST_CHECKED}
    StrCpy $Escolha "rust"
    StrCpy $Padrao "rust"
  ${Else}
    StrCpy $Escolha "duas"
    ${NSD_GetState} $PadraoRust $2
    ${If} $2 == ${BST_CHECKED}
      StrCpy $Padrao "rust"
    ${Else}
      StrCpy $Padrao "electron"
    ${EndIf}
  ${EndIf}
FunctionEnd

Section "Instalar"
  InitPluginsDir
  ${If} $Escolha != "rust"
    DetailPrint "Instalando a versão Electron…"
    File "/oname=$PLUGINSDIR\capygit-electron.exe" "${ELECTRON_SETUP}"
    ExecWait '"$PLUGINSDIR\capygit-electron.exe" /S' $0
    ${If} $0 != 0
      MessageBox MB_ICONSTOP "A instalação da versão Electron falhou (código $0)."
      Abort
    ${EndIf}
  ${EndIf}
  ${If} $Escolha != "electron"
    DetailPrint "Instalando a versão Rust…"
    File "/oname=$PLUGINSDIR\capygit-rust.exe" "${RUST_SETUP}"
    ExecWait '"$PLUGINSDIR\capygit-rust.exe" /S' $0
    ${If} $0 != 0
      MessageBox MB_ICONSTOP "A instalação da versão Rust falhou (código $0)."
      Abort
    ${EndIf}
  ${EndIf}

  ; Versão padrão: o mesmo arquivo que as duas versões leem ao abrir.
  DetailPrint "Versão padrão: $Padrao"
  FileOpen $1 "$APPDATA\capygit-versao.json" w
  FileWrite $1 '{ "padrao": "$Padrao" }'
  FileClose $1
SectionEnd

Function AbrirPadrao
  ${If} $Padrao == "rust"
    Exec '"$LOCALAPPDATA\CapyGit Rust\capygit-rust.exe"'
  ${Else}
    Exec '"$LOCALAPPDATA\Programs\CapyGit\CapyGit.exe"'
  ${EndIf}
FunctionEnd
