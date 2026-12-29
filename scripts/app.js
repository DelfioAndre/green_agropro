// ============================================================
// 🌾 GREEN AGRO COMMODITIES - SISTEMA DE IRRIGAÇÃO INTELIGENTE
// ============================================================
// Sistema automatizado para monitoramento e controle de irrigação
// com sensores de temperatura, humidade e solo
// ============================================================

// ============================================================
// 1️⃣ CONFIGURAÇÕES E CONSTANTES
// ============================================================

// 🔧 Configuração do Firebase
const firebaseConfig = {
    apiKey: "AIzaSyAmCLjrlCifSFtBjMmqYCr1b0mIQzNs3BM",
    authDomain: "terraflow-iot.firebaseapp.com",
    databaseURL: "https://terraflow-iot-default-rtdb.firebaseio.com",
    projectId: "terraflow-iot",
    storageBucket: "terraflow-iot.firebasestorage.app",
    messagingSenderId: "587013523936",
    appId: "1:587013523936:web:c96773b6ee7621835c0385",
    measurementId: "G-MB35XTLT4Z"
};

// 🔑 Chaves API externas
const VAPID_KEY = "BE3EvV6kB9ZEnaR6LxVACZiMKUb2eNdrL3rM7MuN7cv6ed_LQYziva2LI3eJNpqqwNH6ZQ7phXl98nyJQxtTmdo";
const WEATHER_API_KEY = "ca50095dd2e55f8a7fff4b1c5db19763";

// ⏱️ Constantes de tempo e limites
const OFFLINE_TIMEOUT = 60000;        // 60 segundos
const MOTOR_MAX_TIME = 120000;        // 2 minutos
const HYSTERESIS_OFFSET = 5;          // Histerese para irrigação

function renderIcon(name, id = '') {
    const aliases = { alert: 'triangle-alert', check: 'circle-check', x: 'circle-x', stop: 'square' };
    const iconId = id ? ` id="${id}"` : '';
    return `<i data-lucide="${aliases[name] || name}" class="ui-icon"${iconId} aria-hidden="true"></i>`;
}

function setSensorValue(id, value) {
    document.getElementById(id).querySelector('.sensor-number').textContent = value;
}

// ============================================================
// 2️⃣ VARIÁVEIS GLOBAIS
// ============================================================

// 🌐 Firebase
let database, messaging, analytics;

// 👤 Usuário
let usuarioAtual = '';

// 🏃 Motor e Automação
let motorEstado = 'off';              // Estado local: 'on' | 'off'
let autoMode = false;                 // Modo automático ativo?
let motorStartTime = 0;               // Timestamp de início do motor
let ultimoComandoAuto = null;         // Último comando automático enviado
let timeoutAutoDesliga = null;        // ID do timeout de auto-desligamento
let ultimoResultadoComandoExibido = '';
let comandoPendenteId = '';
let timeoutConfirmacaoComando = null;
let bloqueioSegurancaAtivo = false;
let acaoAposDesbloqueio = '';

// 📊 Sensores
let lastUpdateTime = 0;               // Última vez que dados foram recebidos
let esp32Offline = false;
let chanceChuva = 0;                  // Chance de chuva em %
let rainAlertActive = false;          // Alerta de chuva ativo?
let sensoresAdicionais = [];          // Sensores personalizados adicionados

// 🗺️ Interface
let map;                              // Mapa Leaflet
let charts = {};                      // Gráficos Chart.js
let recognition;                      // Speech Recognition

// 🤖 IA
let modeloPrevisao;                   // Modelo TensorFlow

// ============================================================
// 3️⃣ FUNÇÕES DE AUTENTICAÇÃO
// ============================================================

/**
 * Realiza login do usuário
 * Valida código de acesso e inicializa o dashboard
 */
function fazerLogin() {
    const code = document.getElementById('access-code').value;
    if (code === '1234') {
        // Oculta tela de login e mostra dashboard
        document.getElementById('login-screen').classList.add('hidden');
        document.getElementById('dashboard-screen').classList.add('visible');
        
        // Configura dados do usuário
        document.getElementById('userDisplay').textContent = document.getElementById('username').value || 'Usuário';
        usuarioAtual = document.getElementById('username').value || 'Usuário';
        
        // Ativa primeira página
        document.querySelector('.nav-item[data-page="dashboard"]').classList.add('active');
        
        // Mostra overlay de carregamento
        const overlay = document.getElementById('loadingOverlay');
        if (overlay) overlay.style.display = 'flex';
        
        // Inicializa componentes
        iniciarFirebase();
        iniciarDashboard();
        iniciarMapa();
        iniciarPrevisaoTempo();
        iniciarModeloIA();
        
        // Oculta overlay após inicialização
        setTimeout(() => {
            if (overlay) overlay.style.display = 'none';
        }, 1000);
    } else {
        showToast('Senha incorreta', 'error');
    }

    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || document.getElementById('login-screen').classList.contains('hidden')) return;
        if (event.target === document.getElementById('username') || event.target === document.getElementById('access-code')) {
            fazerLogin();
        }
    });
}

/**
 * Realiza logout do usuário
 */
function logout() {
    document.getElementById('login-screen').classList.remove('hidden');
    document.getElementById('dashboard-screen').classList.remove('visible');
    document.getElementById('access-code').value = '';
    showToast('👋 Desconectado com sucesso!', 'info');
}

// ============================================================
// 4️⃣ FUNÇÕES DE INTERFACE
// ============================================================

/**
 * Mostra notificação toast (alerta temporário)
 * @param {string} message - Mensagem a exibir
 * @param {string} type - Tipo: 'info', 'warning', 'error', 'success'
 */
function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast-notification ${type}`;
    let icon = 'info';
    if (type === 'warning') icon = 'alert';
    if (type === 'error') icon = 'x';
    if (type === 'success') icon = 'check';
    toast.innerHTML = `${renderIcon(icon)} ${message}`;
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 3000);
}

/**
 * Alterna visibilidade da barra lateral
 */
function toggleSidebar() {
    document.getElementById('sidebar').classList.toggle('open');
    document.querySelector('.sidebar-overlay').classList.toggle('active');
}

/**
 * Alterna modo escuro/claro
 */
function toggleDarkMode() {
    const toggle = document.getElementById('darkModeToggle');
    toggle.classList.toggle('active');
    if (toggle.classList.contains('active')) {
        document.documentElement.setAttribute('data-theme', 'dark');
        localStorage.setItem('theme', 'dark');
    } else {
        document.documentElement.setAttribute('data-theme', 'light');
        localStorage.setItem('theme', 'light');
    }
    atualizarTemaGraficos();
}

/**
 * Muda de página no dashboard
 * @param {string} pagina - Nome da página: 'dashboard', 'graficos', etc
 */
function mudarPagina(pagina) {
    document.querySelectorAll('.nav-item').forEach(item => item.classList.remove('active'));
    document.querySelector(`.nav-item[data-page="${pagina}"]`).classList.add('active');
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    document.getElementById(`page-${pagina}`).classList.add('active');
    
    const titulos = {
        dashboard: 'Dashboard',
        graficos: 'Gráficos',
        dispositivos: 'Dispositivos',
        alertas: 'Alertas',
        configuracoes: 'Configurações'
    };
    document.getElementById('pageTitle').textContent = titulos[pagina];

    document.querySelector('.main-content').scrollTop = 0;
    
    if (pagina === 'graficos') {
        setTimeout(() => Object.values(charts).forEach(chart => chart?.resize()), 0);
    }
    if (pagina === 'dispositivos' && map) setTimeout(() => map.invalidateSize(), 100);
    if (pagina === 'alertas') carregarLogs();
    if (window.innerWidth <= 768 && document.getElementById('sidebar').classList.contains('open')) {
        toggleSidebar();
    }
}

/**
 * Atualiza data e hora em tempo real
 */
function atualizarDataHora() {
    const agora = new Date();
    document.getElementById('currentDate').textContent = agora.toLocaleDateString('pt-BR');
    document.getElementById('currentTime').textContent = agora.toLocaleTimeString('pt-BR');
}

// ============================================================
// 5️⃣ FUNÇÕES FIREBASE
// ============================================================

/**
 * Inicializa conexão com Firebase
 * Configura listeners e monitora estado da conexão
 */
function iniciarFirebase() {
    try {
        firebase.initializeApp(firebaseConfig);
        database = firebase.database();
        messaging = firebase.messaging();
        analytics = firebase.analytics();
        console.log('✅ Firebase conectado');

        database.ref('estado').on('value', (snapshot) => {
            const dados = snapshot.val();
            if (dados) {
                atualizarEstadoFirebase(dados);
                lastUpdateTime = Date.now();
            }
        });

        database.ref('telemetria').on('value', (snapshot) => {
            const modo = snapshot.val();
            if (modo) atualizarDadosFirebase(modo);
        });

        // Verifica desconexão periódica
        setInterval(() => {
            if (lastUpdateTime > 0 && (Date.now() - lastUpdateTime) > OFFLINE_TIMEOUT) {
                resetToOffline();
            }
        }, 10000);

        // Listener para limite de umidade
        const updateHistereseDisplay = () => {
            const limUmido = parseInt(document.getElementById('limiteUmido')?.value || 60);
            const histereseVal = limUmido - HYSTERESIS_OFFSET;
            document.getElementById('histereseDisplay').innerText = histereseVal;
        };
        document.getElementById('limiteUmido')?.addEventListener('change', updateHistereseDisplay);
        updateHistereseDisplay();

    } catch (e) {
        console.error('❌ Erro Firebase:', e);
        showToast('Erro ao conectar Firebase', 'error');
    }
}

/**
 * Define todos os elementos como offline
 * Chamado quando ESP32 não responde há muito tempo
 */
function resetToOffline() {
    if (esp32Offline) return;
    esp32Offline = true;
    console.log("⚠️ ESP32 offline detectado!");
    
    // Dados dos sensores
    setSensorValue('tempValue', '--.-');
    document.getElementById('tempProgress').style.width = '0%';
    document.getElementById('tempStatus').innerHTML = `${renderIcon('clock')} Aguardando dados`;
    document.getElementById('tempStatus').className = 'sensor-status status-offline';
    
    setSensorValue('humValue', '--.-');
    document.getElementById('humProgress').style.width = '0%';
    document.getElementById('humStatus').innerHTML = `${renderIcon('clock')} Aguardando dados`;
    document.getElementById('humStatus').className = 'sensor-status status-offline';
    
    setSensorValue('soilValue', '--.-');
    document.getElementById('soilProgress').style.width = '0%';
    document.getElementById('soilStatus').innerHTML = `${renderIcon('clock')} Aguardando dados`;
    document.getElementById('soilStatus').className = 'sensor-status status-offline';
    
    // Status ESP32
    document.getElementById('espStatus').innerHTML = 'Offline';
    document.getElementById('espStatus').className = 'status-value offline';
    document.getElementById('espStatus2').innerHTML = 'Offline';
    document.getElementById('espStatus2').className = 'status-value offline';
    
    // WiFi
    document.getElementById('wifiStatus').innerHTML = 'Desconectado';
    document.getElementById('wifiStatus').className = 'status-value offline';
    document.getElementById('wifiStatus2').innerHTML = 'Desconectado';
    document.getElementById('wifiStatus2').className = 'status-value offline';
    
    // IP e última comunicação
    document.getElementById('espIP').textContent = '---.---.---.---';
    document.getElementById('ultimaComunicacao').textContent = '---';
    
    // Status dos sensores individuais
    ['sensorTempStatus', 'sensorHumStatus', 'sensorSoilStatus'].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.innerHTML = 'Desconectado';
            el.className = 'status-value offline';
        }
    });
    
    ['sensorTempStatusCard', 'sensorHumStatusCard', 'sensorSoilStatusCard'].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.innerHTML = 'Desconectado';
            el.className = 'status-value offline';
        }
    });
    
    // Status do motor
    document.getElementById('motorStatusDisplay').innerHTML = 'Desconectado';
    document.getElementById('motorStatusDisplay').className = 'status-value offline';
    document.getElementById('motorStatusDisplay2').innerHTML = 'Desconectado';
    document.getElementById('motorStatusDisplay2').className = 'status-value offline';
    document.getElementById('motorStatusBar').innerHTML = `${renderIcon('settings')} Sistema aguardando conexão`;
    document.getElementById('motorStatusBar').style.background = 'var(--gray-100)';
    
    // Desabilita botões
    document.querySelectorAll('.btn-control').forEach(btn => {
        btn.disabled = true;
        btn.style.opacity = '0.5';
    });
    
    addAlert('ESP32 offline! Aguardando reconexão...', 'warning');
}

/**
 * Atualiza a interface com dados recebidos do Firebase
 * @param {object} dados - Dados dos sensores
 */
function atualizarDadosFirebase(dados) {
    console.log("📥 Dados recebidos:", dados);
    
    if (esp32Offline || (lastUpdateTime > 0 && (Date.now() - lastUpdateTime) > OFFLINE_TIMEOUT)) {
        addAlert('ESP32 reconectado! Dados recebidos.', 'success');
    }
    esp32Offline = false;
    lastUpdateTime = Date.now();

    // Atualiza temperatura
    if (dados.temperatura !== undefined && dados.temperatura !== null) {
        let temp = parseFloat(dados.temperatura);
        if (!isNaN(temp)) {
            setSensorValue('tempValue', temp);
            const TEMP_MAX = 45;
            let percent = (temp / TEMP_MAX) * 100;
            if (percent > 100) percent = 100;
            document.getElementById('tempProgress').style.width = percent + '%';
            document.getElementById('tempStatus').innerHTML = '✓ Online';
            document.getElementById('tempStatus').className = 'sensor-status status-good';
            
            // Atualiza em várias áreas da interface
            ['configTempStatus', 'sensorTempStatus', 'sensorTempStatusCard'].forEach(id => {
                const el = document.getElementById(id);
                if (el) {
                    el.innerHTML = temp + '°C';
                    el.className = 'status-value online';
                }
            });
        }
    }

    // Atualiza humidade do ar
    if (dados.humidadeAr !== undefined && dados.humidadeAr !== null) {
        let hum = parseFloat(dados.humidadeAr);
        if (!isNaN(hum)) {
            setSensorValue('humValue', hum);
            document.getElementById('humProgress').style.width = hum + '%';
            document.getElementById('humStatus').innerHTML = '✓ Online';
            document.getElementById('humStatus').className = 'sensor-status status-good';
            
            ['configHumStatus', 'sensorHumStatus', 'sensorHumStatusCard'].forEach(id => {
                const el = document.getElementById(id);
                if (el) {
                    el.innerHTML = hum + '%';
                    el.className = 'status-value online';
                }
            });
        }
    }

    // Atualiza leitura RAW do solo
    if (dados.soloRaw !== undefined && dados.soloRaw !== null) {
        let solo = parseFloat(dados.soloRaw);
        if (!isNaN(solo)) {
            setSensorValue('soilValue', solo);
            document.getElementById('soilProgress').style.width = solo + '%';
            document.getElementById('soilStatus').innerHTML = '✓ Online';
            document.getElementById('soilStatus').className = 'sensor-status status-good';
            
            ['configSoilStatus', 'sensorSoilStatus', 'sensorSoilStatusCard'].forEach(id => {
                const el = document.getElementById(id);
                if (el) {
                    el.innerHTML = solo + '%';
                    el.className = 'status-value online';
                }
            });
            
        }
    }

    // Atualiza status ESP32
    document.getElementById('espStatus').innerHTML = 'Online';
    document.getElementById('espStatus').className = 'status-value online';
    document.getElementById('espStatus2').innerHTML = 'Online';
    document.getElementById('espStatus2').className = 'status-value online';
    document.getElementById('wifiStatus').innerHTML = 'Conectado';
    document.getElementById('wifiStatus').className = 'status-value online';
    document.getElementById('wifiStatus2').innerHTML = 'Conectado';
    document.getElementById('wifiStatus2').className = 'status-value online';
    
    if (dados.ip) document.getElementById('espIP').textContent = dados.ip;
    document.getElementById('ultimaComunicacao').textContent = new Date().toLocaleTimeString();

    atualizarUIModo();

    // Atualiza gráficos
    atualizarGraficos(dados);
}

function atualizarEstadoFirebase(dados) {
    bloqueioSegurancaAtivo = dados.bloqueioSeguranca === true;
    if (dados.modo === 'auto' || dados.modo === 'manual') {
        autoMode = dados.modo === 'auto';
    }
    if (typeof dados.bombaLigada === 'boolean') {
        motorEstado = dados.bombaLigada ? 'on' : 'off';
        atualizarUIMotor(motorEstado, autoMode);
    }
    if (comandoPendenteId && dados.ultimoComandoId === comandoPendenteId &&
        dados.ultimoResultadoComando && dados.ultimoResultadoComando !== ultimoResultadoComandoExibido) {
        ultimoResultadoComandoExibido = dados.ultimoResultadoComando;
        const tipoResultado = dados.bloqueioSeguranca ? 'error' : 'info';
        showToast(dados.ultimoResultadoComando, tipoResultado);
        addAlert(dados.ultimoResultadoComando, tipoResultado);
        const motorStatusBar = document.getElementById('motorStatusBar');
        if (motorStatusBar) motorStatusBar.title = dados.ultimoResultadoComando;
        if (acaoAposDesbloqueio && dados.ultimoResultadoComando.startsWith('Desbloqueado')) {
            const proximaAcao = acaoAposDesbloqueio;
            acaoAposDesbloqueio = '';
            comandoPendenteId = '';
            if (timeoutConfirmacaoComando) {
                clearTimeout(timeoutConfirmacaoComando);
                timeoutConfirmacaoComando = null;
            }
            enviarComandoMotor(proximaAcao);
            return;
        }
        comandoPendenteId = '';
        if (timeoutConfirmacaoComando) {
            clearTimeout(timeoutConfirmacaoComando);
            timeoutConfirmacaoComando = null;
        }
    }
    atualizarUIModo();
}

// ============================================================
// 6️⃣ FUNÇÕES DE CONTROLE DO MOTOR
// ============================================================

/**
 * Controla o motor (CONTROLE MANUAL)
 * @param {string} comando - 'on' (ligar), 'off' (desligar), 'auto' (automático)
 */
function controlarMotor(comando) {
    // Impede controle manual em modo automático
    if ((comando === 'on' || comando === 'off') && autoMode) {
        showToast('Modo automático ativo! Desative para controle manual.', 'warning');
        return;
    }

    // 🤖 Alternar para modo automático
    if (comando === 'auto') {
        if (bloqueioSegurancaAtivo) {
            acaoAposDesbloqueio = 'auto';
            enviarComandoMotor('desbloquear');
        } else {
            enviarComandoMotor('auto');
        }
        return;
    }

    // 🟢 Ligar motor MANUALMENTE
    if (comando === 'on') {
        enviarComandoMotor('on');
    }
    // 🔴 Desligar motor MANUALMENTE
    else if (comando === 'off') {
        enviarComandoMotor('off');
    }
}

function alternarMotor() {
    controlarMotor(motorEstado === 'on' ? 'off' : 'on');
}

function enviarComandoMotor(acao) {
    if (!database) {
        showToast('Firebase indisponível', 'error');
        return;
    }

    const id = (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`);
    comandoPendenteId = id;
    if (timeoutConfirmacaoComando) clearTimeout(timeoutConfirmacaoComando);
    timeoutConfirmacaoComando = setTimeout(() => {
        if (comandoPendenteId === id) {
            comandoPendenteId = '';
            acaoAposDesbloqueio = '';
            showToast('O ESP32 não confirmou o pedido dentro de 15 segundos.', 'warning');
        }
    }, 15000);
    database.ref('comandos/motor').set({ id, acao })
        .catch(error => {
            if (comandoPendenteId === id) comandoPendenteId = '';
            if (timeoutConfirmacaoComando) {
                clearTimeout(timeoutConfirmacaoComando);
                timeoutConfirmacaoComando = null;
            }
            console.error('Erro ao enviar comando:', error);
            showToast('Não foi possível enviar o pedido ao Firebase.', 'error');
        });
}

/**
 * Atualiza UI do motor
 * @param {string} estado - 'on' ou 'off'
 * @param {boolean} isAuto - Se é ação automática
 */
function atualizarUIMotor(estado, isAuto = false) {
    const modoText = isAuto ? '(Auto)' : '(Manual)';
    const statusClass = estado === 'on' ? 'online' : 'offline';
    const statusText = estado === 'on' ? 'Ligado' : 'Desligado';
    const bgColor = estado === 'on' ? '#d1fae5' : '#fee2e2';
    const icon = estado === 'on' ? 'play' : 'stop';
    
    // Atualiza displays de status
    document.getElementById('motorStatusDisplay').textContent = statusText + ' ' + modoText;
    document.getElementById('motorStatusDisplay').className = 'status-value ' + statusClass;
    document.getElementById('motorStatusDisplay2').textContent = statusText + ' ' + modoText;
    document.getElementById('motorStatusDisplay2').className = 'status-value ' + statusClass;
    
    // Atualiza barra de status
    const bar = document.getElementById('motorStatusBar');
    bar.innerHTML = `${renderIcon(icon)} Motor ${statusText.toUpperCase()} ${modoText}`;
    bar.style.background = bgColor;
    
    const motorToggle = document.getElementById('motorToggle');
    if (motorToggle) {
        const ligado = estado === 'on';
        motorToggle.classList.toggle('active', ligado);
        motorToggle.classList.toggle('on', !ligado);
        motorToggle.classList.toggle('off', ligado);
        motorToggle.setAttribute('aria-pressed', String(ligado));
        motorToggle.setAttribute('aria-label', ligado ? 'Desligar motor' : 'Ligar motor');
        const label = motorToggle.querySelector('.motor-toggle-label');
        if (label) label.textContent = ligado ? 'Desligar' : 'Ligar';
    }
}

function atualizarUIModo() {
    const indisponivel = esp32Offline || lastUpdateTime === 0;
    const motorToggle = document.getElementById('motorToggle');
    const btnAuto = document.querySelector('.btn-control.auto');
    const toggleAuto = document.getElementById('autoModeToggle');

    if (toggleAuto) toggleAuto.classList.toggle('active', autoMode);
    if (btnAuto) {
        btnAuto.classList.toggle('active', autoMode);
        btnAuto.disabled = indisponivel;
        btnAuto.style.opacity = indisponivel ? '0.5' : '1';
    }

    if (motorToggle) {
        motorToggle.disabled = indisponivel || autoMode || Boolean(comandoPendenteId);
        motorToggle.style.opacity = motorToggle.disabled ? '0.5' : '1';
    }
}

/**
 * Alterna entre modo automático e manual
 */
function toggleAutoMode() {
    if (autoMode) {
        enviarComandoMotor('manual');
    } else {
        if (bloqueioSegurancaAtivo) {
            acaoAposDesbloqueio = 'auto';
            enviarComandoMotor('desbloquear');
        } else {
            enviarComandoMotor('auto');
        }
    }
}

// ============================================================
// 7️⃣ FUNÇÕES DE GRÁFICOS
// ============================================================

function getChartTheme() {
    const dark = document.documentElement.getAttribute('data-theme') === 'dark';

    return dark
        ? {
            text: '#c2ccbe',
            grid: 'rgba(194, 204, 190, 0.12)',
            surface: '#26342b',
            tooltipBackground: '#202a23',
            tooltipBorder: 'rgba(255, 255, 255, 0.12)',
            tooltipText: '#eff3ea'
        }
        : {
            text: '#687568',
            grid: 'rgba(44, 59, 50, 0.09)',
            surface: '#fffefa',
            tooltipBackground: '#293a2f',
            tooltipBorder: 'rgba(255, 255, 255, 0.16)',
            tooltipText: '#fffefa'
        };
}

function createChartOptions({ unit, max, showLegend = false, combined = false }) {
    const theme = getChartTheme();
    const axisTicks = {
        color: theme.text,
        padding: 10,
        font: { family: "'Segoe UI', Tahoma, sans-serif", size: 11 },
        maxTicksLimit: 8
    };

    const scales = {
        x: {
            grid: { display: false, drawTicks: false },
            border: { display: false },
            ticks: { ...axisTicks, maxRotation: 0 }
        },
        y: {
            min: 0,
            max,
            grid: { color: theme.grid, drawTicks: false },
            border: { display: false },
            ticks: {
                ...axisTicks,
                callback: value => `${value}${unit}`
            }
        }
    };

    if (combined) {
        scales.temperature = {
            position: 'right',
            min: 0,
            max: 50,
            grid: { display: false, drawTicks: false },
            border: { display: false },
            ticks: {
                ...axisTicks,
                callback: value => `${value} °C`
            }
        };
    }

    return {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        layout: { padding: { top: 8, right: 8, bottom: 0, left: 0 } },
        animation: { duration: 450, easing: 'easeOutCubic' },
        plugins: {
            legend: {
                display: showLegend,
                position: 'bottom',
                labels: {
                    color: theme.text,
                    usePointStyle: true,
                    pointStyle: 'circle',
                    boxWidth: 8,
                    boxHeight: 8,
                    padding: 18,
                    font: { family: "'Segoe UI', Tahoma, sans-serif", size: 12 }
                }
            },
            tooltip: {
                backgroundColor: theme.tooltipBackground,
                titleColor: theme.tooltipText,
                bodyColor: theme.tooltipText,
                borderColor: theme.tooltipBorder,
                borderWidth: 1,
                padding: 12,
                cornerRadius: 10,
                displayColors: showLegend,
                usePointStyle: true,
                titleFont: { family: "'Segoe UI', Tahoma, sans-serif", size: 12, weight: '600' },
                bodyFont: { family: "'Segoe UI', Tahoma, sans-serif", size: 12 }
            }
        },
        scales
    };
}

function atualizarTemaGraficos() {
    const theme = getChartTheme();

    Object.values(charts).forEach(chart => {
        if (!chart) return;

        chart.options.plugins.legend.labels.color = theme.text;
        Object.values(chart.options.scales).forEach(scale => {
            if (scale.ticks) scale.ticks.color = theme.text;
            if (scale.grid && scale.grid.display !== false) scale.grid.color = theme.grid;
        });
        chart.options.plugins.tooltip.backgroundColor = theme.tooltipBackground;
        chart.options.plugins.tooltip.borderColor = theme.tooltipBorder;
        chart.options.plugins.tooltip.titleColor = theme.tooltipText;
        chart.options.plugins.tooltip.bodyColor = theme.tooltipText;
        chart.data.datasets.forEach(dataset => {
            dataset.pointBorderColor = theme.surface;
            dataset.pointHoverBorderColor = theme.surface;
        });
        chart.update('none');
    });
}

/**
 * Atualiza gráficos com novos dados
 * @param {object} dados - Dados dos sensores
 */
function atualizarGraficos(dados) {
    const hora = new Date().getHours();
    if (charts.mainChart) {
        charts.mainChart.data.datasets[0].data[hora] = dados.temperatura;
        charts.mainChart.data.datasets[1].data[hora] = dados.humidadeAr;
        charts.mainChart.data.datasets[2].data[hora] = dados.soloRaw;
        charts.mainChart.update();
    }
    if (charts.tempChart && dados.temperatura) {
        charts.tempChart.data.datasets[0].data[hora] = dados.temperatura;
        charts.tempChart.update();
    }
    if (charts.humChart && dados.humidadeAr) {
        charts.humChart.data.datasets[0].data[hora] = dados.humidadeAr;
        charts.humChart.update();
    }
    if (charts.soilChart && dados.soloRaw) {
        charts.soilChart.data.datasets[0].data[hora] = dados.soloRaw;
        charts.soilChart.update();
    }
}

/**
 * Inicializa gráficos do dashboard
 */
function iniciarGraficos() {
    Object.values(charts).forEach(chart => {
        if (chart && typeof chart.destroy === 'function') chart.destroy();
    });

    const labels = Array.from({ length: 24 }, (_, i) => i + ':00');
    const theme = getChartTheme();
    const createDataset = (label, data, color, fill, yAxisID) => ({
        label,
        data,
        yAxisID,
        borderColor: color,
        backgroundColor: fill,
        borderWidth: 2.5,
        borderCapStyle: 'round',
        borderJoinStyle: 'round',
        tension: 0.36,
        fill: true,
        spanGaps: true,
        pointRadius: context => {
            if (context.raw === null || context.raw === undefined) return 0;
            const hasOtherPoint = context.dataset.data.some((value, index) =>
                index !== context.dataIndex && value !== null && value !== undefined
            );
            return hasOtherPoint ? 0 : 4;
        },
        pointHoverRadius: 5,
        pointHitRadius: 12,
        pointBackgroundColor: color,
        pointBorderColor: theme.surface,
        pointBorderWidth: 1.5,
        pointHoverBorderColor: theme.surface,
        pointHoverBorderWidth: 2
    });

    const temperature = '#c47a61';
    const airHumidity = '#6c939b';
    const soilHumidity = '#718b58';

    // Gráfico principal (3 sensores)
    charts.mainChart = new Chart(document.getElementById('mainChart'), {
        type: 'line',
        data: {
            labels,
            datasets: [
                createDataset('Temperatura (°C)', Array(24).fill(null), temperature, 'rgba(196, 122, 97, 0.12)', 'temperature'),
                createDataset('Humidade do ar (%)', Array(24).fill(null), airHumidity, 'rgba(108, 147, 155, 0.12)', 'y'),
                createDataset('Humidade do solo (%)', Array(24).fill(null), soilHumidity, 'rgba(113, 139, 88, 0.12)', 'y')
            ]
        },
        options: createChartOptions({ unit: '%', max: 100, showLegend: true, combined: true })
    });
    
    // Gráfico de temperatura
    charts.tempChart = new Chart(document.getElementById('tempChart'), {
        type: 'line',
        data: { labels, datasets: [createDataset('Temperatura (°C)', Array(24).fill(null), temperature, 'rgba(196, 122, 97, 0.12)', 'y')] },
        options: createChartOptions({ unit: ' °C', max: 50 })
    });
    
    // Gráfico de humidade do ar
    charts.humChart = new Chart(document.getElementById('humChart'), {
        type: 'line',
        data: { labels, datasets: [createDataset('Humidade do ar (%)', Array(24).fill(null), airHumidity, 'rgba(108, 147, 155, 0.12)', 'y')] },
        options: createChartOptions({ unit: '%', max: 100 })
    });
    
    // Gráfico de humidade do solo
    charts.soilChart = new Chart(document.getElementById('soilChart'), {
        type: 'line',
        data: { labels, datasets: [createDataset('Humidade do solo (%)', Array(24).fill(null), soilHumidity, 'rgba(113, 139, 88, 0.12)', 'y')] },
        options: createChartOptions({ unit: '%', max: 100 })
    });
}

// ============================================================
// 8️⃣ FUNÇÕES DE SENSORES E CONFIGURAÇÃO
// ============================================================

/**
 * Inicializa mapa Leaflet
 */
function iniciarMapa() {
    map = L.map('map').setView([-15.1167, 39.2667], 13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap'
    }).addTo(map);
    L.marker([-15.1167, 39.2667]).addTo(map).bindPopup('<b>ESP32</b><br>Aguardando dados...');
}

/**
 * Inicializa previsão de tempo
 */
async function iniciarPrevisaoTempo() {
    navigator.geolocation.getCurrentPosition(async (pos) => {
        try {
            const url = `https://api.openweathermap.org/data/2.5/forecast?lat=${pos.coords.latitude}&lon=${pos.coords.longitude}&units=metric&lang=pt_br&appid=${WEATHER_API_KEY}`;
            const response = await fetch(url);
            const data = await response.json();
            
            let maxPop = 0;
            for (let i = 0; i < 2; i++) {
                if (data.list[i] && data.list[i].pop) {
                    maxPop = Math.max(maxPop, data.list[i].pop * 100);
                }
            }
            chanceChuva = maxPop;
            
            const primeiraPrevisao = data.list[0];
            const icone = primeiraPrevisao.weather[0].icon;
            const temp = primeiraPrevisao.main.temp;
            const desc = primeiraPrevisao.weather[0].description;
            
            document.getElementById('previsaoConteudo').innerHTML = `
                <img src="https://openweathermap.org/img/wn/${icone}.png">
                <div>
                    <strong>${temp}°C</strong> - ${desc}<br>
                    <small>${renderIcon('cloud-rain')} Chance de chuva: ${chanceChuva}%</small>
                </div>
            `;
            
            const rainAlertDiv = document.getElementById('rainAlert');
            const rainAlertMsg = document.getElementById('rainAlertMsg');
            if (chanceChuva > 90) {
                rainAlertDiv.style.display = 'flex';
                rainAlertMsg.textContent = `Atenção: ${chanceChuva}% de chance de chuva.`;
                if (!rainAlertActive) {
                    rainAlertActive = true;
                    addAlert(`Alerta: ${chanceChuva}% de chance de chuva.`, 'warning');
                }
            } else {
                rainAlertDiv.style.display = 'none';
                if (rainAlertActive) {
                    rainAlertActive = false;
                    addAlert('Condições normais. Alerta de chuva encerrado.', 'success');
                }
            }
        } catch (e) {
            console.error('Erro previsão:', e);
            document.getElementById('previsaoConteudo').innerHTML = 'Erro na previsão';
        }
    }, () => {
        document.getElementById('previsaoConteudo').innerHTML = 'Permita localização';
    });
}

/**
 * Inicializa reconhecimento de voz
 */
function iniciarEscuta() {
    if (!recognition) { alert('Seu navegador não suporta voz'); return; }
    const btn = document.querySelector('.voice-btn');
    btn.classList.add('listening');
    btn.innerHTML = `${renderIcon('mic')} Ouvindo...`;
    recognition.start();
    recognition.onresult = (e) => {
        const comando = e.results[0][0].transcript.toLowerCase();
        btn.classList.remove('listening');
        btn.innerHTML = `${renderIcon('mic')} Comando de Voz`;
        if (comando.includes('modo automático') || comando.includes('modo auto')) {
            toggleAutoMode();
        } else if (comando.includes('ligar motor')) {
            controlarMotor('on');
        } else if (comando.includes('desligar motor')) {
            controlarMotor('off');
        } else {
            showToast('Comando não reconhecido: ' + comando, 'warning');
        }
    };
    recognition.onerror = () => { btn.classList.remove('listening'); };
    recognition.onend = () => { btn.classList.remove('listening'); };
}

/**
 * Inicializa modelo de IA para previsões
 */
async function iniciarModeloIA() {
    modeloPrevisao = tf.sequential();
    modeloPrevisao.add(tf.layers.dense({ units: 10, inputShape: [1], activation: 'relu' }));
    modeloPrevisao.add(tf.layers.dense({ units: 1 }));
    modeloPrevisao.compile({ loss: 'meanSquaredError', optimizer: 'adam' });
}

/**
 * Adiciona novo sensor customizado
 */
function adicionarSensor() {
    const novoSensor = {
        tipo: document.getElementById('tipoSensor').value,
        nome: document.getElementById('nomeSensor').value || 'Novo Sensor',
        gpio: document.getElementById('gpioSensor').value,
        unidade: document.getElementById('unidadeSensor').value,
        id: Date.now()
    };
    sensoresAdicionais.push(novoSensor);
    document.getElementById('sensores-lista').innerHTML += `<div class="setting-item"><div class="setting-info"><strong>${novoSensor.nome}</strong><small>GPIO ${novoSensor.gpio}</small></div><span class="status-value waiting">Aguardando</span></div>`;
    document.getElementById('novoSensorForm').style.display = 'none';
    addAlert('Sensor ' + novoSensor.nome + ' adicionado!', 'success');
}

/**
 * Mostra formulário para adicionar sensor
 */
function mostrarFormSensor() {
    document.getElementById('novoSensorForm').style.display = 'block';
}

/**
 * Cancela adição de sensor
 */
function cancelarAdicionarSensor() {
    document.getElementById('novoSensorForm').style.display = 'none';
}

// ============================================================
// 9️⃣ FUNÇÕES DE LOGS E ALERTAS
// ============================================================

/**
 * Adiciona alerta/notificação
 * @param {string} mensagem - Mensagem do alerta
 * @param {string} tipo - Tipo: 'info', 'warning', 'success'
 */
function addAlert(mensagem, tipo) {
    const alertasLista = document.getElementById('alertasLista');
    if (!alertasLista) return;
    const div = document.createElement('div');
    div.className = 'alert-item';
    const icon = tipo === 'warning' ? 'alert' : tipo === 'success' ? 'check' : 'info';
    div.innerHTML = `<div class="alert-icon ${tipo}">${renderIcon(icon)}</div><div>${mensagem}</div><small>agora</small>`;
    alertasLista.insertBefore(div, alertasLista.firstChild);
    if (alertasLista.children.length > 10) alertasLista.removeChild(alertasLista.lastChild);
    registrarLog('alerta', mensagem);
}

/**
 * Registra log de ação
 * @param {string} acao - Tipo de ação
 * @param {string} detalhes - Detalhes da ação
 */
function registrarLog(acao, detalhes) {
    if (!database) return;
    database.ref('logs').push({
        timestamp: Date.now(),
        usuario: usuarioAtual,
        acao: acao,
        detalhes: detalhes
    });
}

/**
 * Carrega logs do Firebase
 */
function carregarLogs() {
    if (!database) return;
    const data = document.getElementById('filtroData')?.value;
    const acao = document.getElementById('filtroAcao')?.value;
    database.ref('logs').orderByChild('timestamp').limitToLast(50).once('value', (snapshot) => {
        const logsLista = document.getElementById('logsLista');
        logsLista.innerHTML = '';
        let logs = [];
        snapshot.forEach(child => logs.push(child.val()));
        logs.reverse();
        logs.forEach(log => {
            if (data && new Date(log.timestamp).toISOString().split('T')[0] !== data) return;
            if (acao && log.acao !== acao) return;
            const div = document.createElement('div');
            div.className = 'alert-item';
            div.innerHTML = `<div class="alert-icon success">${renderIcon('info')}</div><div><strong>${log.acao.toUpperCase()}</strong> - ${log.detalhes}</div><small>${new Date(log.timestamp).toLocaleTimeString()}</small>`;
            logsLista.appendChild(div);
        });
        if (logsLista.children.length === 0) logsLista.innerHTML = '<div class="alert-item">Nenhum log encontrado</div>';
    });
}

/**
 * Limpa filtros de logs
 */
function limparFiltros() {
    document.getElementById('filtroData').value = '';
    document.getElementById('filtroAcao').value = '';
    carregarLogs();
}

// ============================================================
// 🔟 FUNÇÕES DE EXPORTAÇÃO E BACKUP
// ============================================================

/**
 * Exporta dados para CSV
 */
function exportarDados() {
    if (!database) return;
    database.ref('historico').limitToLast(100).once('value', s => {
        let csv = 'Data/Hora,Temperatura,Humidade Ar,Humidade Solo\n';
        s.forEach(c => {
            const d = c.val();
            csv += `${new Date(d.timestamp).toLocaleString()},${d.temperatura},${d.humidade},${d.solo}\n`;
        });
        const blob = new Blob([csv], { type: 'text/csv' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `greenagro_${new Date().toISOString().split('T')[0]}.csv`;
        a.click();
        addAlert('Dados exportados!', 'success');
    });
}

/**
 * Realiza backup das configurações
 */
function fazerBackup() {
    const backup = {
        data: new Date().toISOString(),
        usuario: usuarioAtual,
        configuracoes: {
            autoMode,
            limiteSeco: document.getElementById('limiteSeco')?.value,
            limiteUmido: document.getElementById('limiteUmido')?.value
        }
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `greenagro_backup_${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    addAlert('Backup realizado!', 'success');
}

/**
 * Solicita permissão para notificações push
 */
function requestNotificationPermission() {
    if (!messaging) return;
    Notification.requestPermission().then(p => {
        if (p === 'granted') {
            messaging.getToken({ vapidKey: VAPID_KEY }).then(token => {
                console.log('Token:', token);
                addAlert('Notificações ativadas!', 'success');
            });
        }
    });
}

// ============================================================
// 1️⃣1️⃣ INICIALIZAÇÃO
// ============================================================

/**
 * Inicializa o dashboard após login
 */
function iniciarDashboard() {
    // Atualiza data/hora a cada segundo
    atualizarDataHora();
    setInterval(atualizarDataHora, 1000);
    
    // Restaura tema salvo
    const savedTheme = localStorage.getItem('theme');
    if (savedTheme === 'dark') {
        document.documentElement.setAttribute('data-theme', 'dark');
        document.getElementById('darkModeToggle').classList.add('active');
    }
    
    // Inicializa gráficos
    iniciarGraficos();
    
    // Carrega logs após 2 segundos
    setTimeout(carregarLogs, 2000);
    
    // Configura estado inicial
    const motorToggleInicial = document.getElementById('motorToggle');
    if (motorToggleInicial) motorToggleInicial.disabled = false;
    document.querySelector('.btn-control.auto').disabled = false;
    autoMode = false;
    document.getElementById('autoModeToggle').classList.remove('active');
    
    // Inicializa reconhecimento de voz se disponível
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SpeechRecognition) recognition = new SpeechRecognition();
    
    console.log('✅ Dashboard inicializado');
}

/**
 * Executado quando a página carrega
 */
window.onload = function () {
    // Limpa campo de senha
    const codeInput = document.getElementById('access-code');
    if (codeInput) codeInput.value = '';
    console.log('✅ Página carregada');
};
