import { setAllowed, isAllowed, requestAccess, signTransaction } from "@stellar/freighter-api";
import { rpc, Contract, xdr, nativeToScVal, scValToNative, TransactionBuilder, Networks } from "@stellar/stellar-sdk";

const SERVER_URL = "https://soroban-testnet.stellar.org";
const NETWORK_PASSPHRASE = Networks.TESTNET;
const server = new rpc.Server(SERVER_URL);

let connectedAddress = null;
let currentContractId = null;

const connectBtn = document.getElementById('connect-wallet-btn');
const walletAddrSpan = document.getElementById('wallet-address');
const loadContractBtn = document.getElementById('load-contract-btn');
const initEscrowBtn = document.getElementById('init-escrow-btn');
const txFeedback = document.getElementById('tx-feedback');
const milestoneList = document.getElementById('milestone-list');
const contractIdInput = document.getElementById('contract-id');
const initGroup = document.getElementById('init-group');

async function connectWallet() {
    if (await isAllowed()) {
        try {
            const access = await requestAccess();
            if (access.error) throw new Error(access.error);
            connectedAddress = access.address ? access.address : access;
            walletAddrSpan.innerText = `${connectedAddress.slice(0, 5)}...${connectedAddress.slice(-4)}`;
            connectBtn.innerText = "Connected";
        } catch (e) {
            console.error(e);
        }
    } else {
        await setAllowed();
        connectWallet();
    }
}

connectBtn.addEventListener('click', connectWallet);

function showFeedback(msg, type) {
    txFeedback.innerText = msg;
    txFeedback.className = `tx-feedback tx-${type}`;
}

async function loadContractState() {
    const cid = contractIdInput.value.trim();
    if (!cid) return;
    currentContractId = cid;
    
    try {
        const contract = new Contract(currentContractId);
        showFeedback("Loading milestones...", "pending");
        
        let tx = new TransactionBuilder(await getAccount(connectedAddress), {
            fee: "100",
            networkPassphrase: NETWORK_PASSPHRASE
        })
        .addOperation(contract.call("get_milestones"))
        .setTimeout(30)
        .build();
        
        const simRes = await server.simulateTransaction(tx);
        
        if (rpc.Api.isSimulationError(simRes)) {
            initGroup.style.display = 'flex';
            showFeedback("Contract not initialized or error loading. You can initialize it.", "warning");
            return;
        }
        
        const result = simRes.result;
        if (result && result.retval) {
            const native = scValToNative(result.retval);
            if (native && native.length > 0) {
                initGroup.style.display = 'none';
                renderMilestones(native);
                showFeedback("Milestones loaded", "success");
            } else {
                initGroup.style.display = 'flex';
                renderMilestones([]);
                showFeedback("Contract is empty. Please initialize it.", "warning");
            }
        } else {
            initGroup.style.display = 'flex';
            renderMilestones([]);
            showFeedback("Contract is empty.", "warning");
        }
    } catch(e) {
        console.error(e);
        initGroup.style.display = 'flex';
        showFeedback("Failed to load contract state. Is it deployed?", "error");
    }
}

loadContractBtn.addEventListener('click', loadContractState);

async function getAccount(pubkey) {
    if(!pubkey) pubkey = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"; // fallback
    const account = await server.getAccount(pubkey).catch(() => null);
    if(account) return account;
    return { accountId: () => pubkey, sequenceNumber: () => "0", incrementSequenceNumber: () => {} }
}

async function submitTx(operation, loadingMsg) {
    if (!connectedAddress) {
        showFeedback("Connect wallet first", "error");
        return;
    }
    
    showFeedback(loadingMsg, "pending");
    try {
        const account = await server.getAccount(connectedAddress);
        let tx = new TransactionBuilder(account, { fee: "100", networkPassphrase: NETWORK_PASSPHRASE })
        .addOperation(operation)
        .setTimeout(30)
        .build();
        
        const simRes = await server.simulateTransaction(tx);
        if (rpc.Api.isSimulationError(simRes)) {
            showFeedback(`Simulation error: ${simRes.error}`, "error");
            return;
        }
        
        tx = rpc.assembleTransaction(tx, NETWORK_PASSPHRASE, simRes).built;
        const signedXdr = await signTransaction(tx.toXDR(), { networkPassphrase: NETWORK_PASSPHRASE });
        const signedTx = TransactionBuilder.fromXDR(signedXdr.signedTxXdr || signedXdr, NETWORK_PASSPHRASE);
        
        let subRes = await server.submitTransaction(signedTx);
        
        if (subRes.status === "PENDING") {
            showFeedback("Transaction submitted, waiting for confirmation...", "pending");
            
            // Poll for status
            let txStatus;
            while(true) {
                await new Promise(r => setTimeout(r, 2000));
                txStatus = await server.getTransaction(subRes.hash);
                if (txStatus.status !== "NOT_FOUND") break;
            }
            if (txStatus.status === "SUCCESS") {
                showFeedback("Transaction confirmed!", "success");
                setTimeout(loadContractState, 1500);
            } else {
                showFeedback(`Transaction failed: ${txStatus.resultXdr}`, "error");
            }
        } else {
             showFeedback(`Transaction submission error`, "error");
        }
    } catch(e) {
        console.error(e);
        showFeedback(`Error: ${e.message}`, "error");
    }
}

initEscrowBtn.addEventListener('click', async () => {
    const contract = new Contract(currentContractId);
    
    // Structure: Milestone { description: String, amount: i128, status: MilestoneStatus }
    const createMilestone = (desc, amount) => {
        return xdr.ScVal.scvMap([
            new xdr.ScMapEntry({
                key: nativeToScVal("amount"),
                val: nativeToScVal(amount, {type: 'i128'})
            }),
            new xdr.ScMapEntry({
                key: nativeToScVal("description"),
                val: nativeToScVal(desc)
            }),
            new xdr.ScMapEntry({
                key: nativeToScVal("status"),
                val: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Pending")])
            })
        ]);
    };

    const milestones = [
        createMilestone("Design", 300),
        createMilestone("Development", 400),
        createMilestone("Delivery", 300)
    ];
    
    const client = nativeToScVal(connectedAddress, { type: "address" });
    const freelancer = nativeToScVal(document.getElementById('init-freelancer').value, { type: "address" });
    const arbitrator = nativeToScVal(document.getElementById('init-arbitrator').value, { type: "address" });
    const token = nativeToScVal(document.getElementById('init-token').value, { type: "address" });
    const msArr = xdr.ScVal.scvVec(milestones);
    
    const op = contract.call("initialize", client, freelancer, arbitrator, token, msArr);
    await submitTx(op, "Initializing Escrow...");
});

window.approveMilestone = async (index) => {
    const contract = new Contract(currentContractId);
    const op = contract.call("approve_milestone", nativeToScVal(index, {type: "u32"}));
    await submitTx(op, `Approving Milestone ${index}...`);
}

window.disputeMilestone = async (index) => {
    const contract = new Contract(currentContractId);
    const op = contract.call("raise_dispute", nativeToScVal(index, {type: "u32"}), nativeToScVal(connectedAddress, {type: "address"}));
    await submitTx(op, `Disputing Milestone ${index}...`);
}

window.resolveDispute = async (index, toFreelancer) => {
    const contract = new Contract(currentContractId);
    const op = contract.call("resolve_dispute", nativeToScVal(index, {type: "u32"}), nativeToScVal(toFreelancer, {type: "bool"}));
    await submitTx(op, `Resolving Dispute for Milestone ${index}...`);
}

function renderMilestones(milestones) {
    milestoneList.innerHTML = '';
    
    if(!milestones || milestones.length === 0) {
        milestoneList.innerHTML = '<p>No milestones found.</p>';
        return;
    }
    
    milestones.forEach((ms, i) => {
        let desc = "", amt = 0, statusVal = 0;
        
        if (ms instanceof Map) {
            desc = ms.get('description') || '';
            amt = ms.get('amount') || 0;
            statusVal = ms.get('status');
        } else if (Array.isArray(ms)) {
            desc = ms[0]; amt = ms[1]; statusVal = ms[2];
        } else {
            desc = ms.description; amt = ms.amount; statusVal = ms.status;
        }
        
        let statusStr = "Pending";
        let statusInt = 0;
        
        if (statusVal === "Disputed" || (statusVal && statusVal[0] === "Disputed") || (statusVal && statusVal.tag === "Disputed")) {
            statusStr = "Disputed"; statusInt = 1;
        } else if (statusVal === "Released" || (statusVal && statusVal[0] === "Released") || (statusVal && statusVal.tag === "Released")) {
            statusStr = "Released"; statusInt = 2;
        }
        
        const card = document.createElement('div');
        card.className = 'milestone-card';
        
        let actionsHtml = '';
        if (statusInt === 0) { // Pending
            actionsHtml = `
                <button class="action-btn btn-approve" onclick="approveMilestone(${i})">Approve</button>
                <button class="action-btn btn-dispute" onclick="disputeMilestone(${i})">Dispute</button>
            `;
        } else if (statusInt === 1) { // Disputed
            actionsHtml = `
                <button class="action-btn btn-resolve-f" onclick="resolveDispute(${i}, true)">Release</button>
                <button class="action-btn btn-resolve-c" onclick="resolveDispute(${i}, false)">Refund</button>
            `;
        }
        
        card.innerHTML = `
            <div class="m-eyebrow">TRANCHE 0${i+1}</div>
            <div class="m-amount">${amt} XLM</div>
            <div class="m-desc">${desc}</div>
            <div class="m-status status-${statusInt}">${statusStr}</div>
            <div class="m-actions">
                ${actionsHtml}
            </div>
        `;
        
        milestoneList.appendChild(card);
    });
}
