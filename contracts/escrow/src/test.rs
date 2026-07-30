#![cfg(test)]

use super::*;
use soroban_sdk::{testutils::Address as _, token, Address, Env, String, Vec};

#[test]
fn test_milestone_escrow() {
    let env = Env::default();
    env.mock_all_auths();

    let contract_id = env.register_contract(None, MilestoneEscrow);
    let client = MilestoneEscrowClient::new(&env, &contract_id);

    let client_addr = Address::generate(&env);
    let freelancer_addr = Address::generate(&env);
    let arbitrator_addr = Address::generate(&env);

    let token_admin = Address::generate(&env);
    let token_contract = env.register_stellar_asset_contract(token_admin.clone());
    let token = token::Client::new(&env, &token_contract);
    let token_admin_client = token::StellarAssetClient::new(&env, &token_contract);

    // Mint some tokens to the client
    token_admin_client.mint(&client_addr, &1000);

    let mut milestones = Vec::new(&env);
    milestones.push_back(Milestone {
        description: String::from_str(&env, "Design"),
        amount: 300,
        status: MilestoneStatus::Pending,
    });
    milestones.push_back(Milestone {
        description: String::from_str(&env, "Development"),
        amount: 400,
        status: MilestoneStatus::Pending,
    });
    milestones.push_back(Milestone {
        description: String::from_str(&env, "Delivery"),
        amount: 300,
        status: MilestoneStatus::Pending,
    });

    client.initialize(&client_addr, &freelancer_addr, &arbitrator_addr, &token_contract, &milestones);

    // Verify contract has the funds
    assert_eq!(token.balance(&contract_id), 1000);
    assert_eq!(token.balance(&client_addr), 0);

    // Approve milestone 0
    client.approve_milestone(&0);

    // Verify freelancer got 300
    assert_eq!(token.balance(&freelancer_addr), 300);
    assert_eq!(token.balance(&contract_id), 700);

    let ms = client.get_milestones();
    assert_eq!(ms.get(0).unwrap().status, MilestoneStatus::Released);

    // Raise dispute on milestone 1 (by freelancer)
    client.raise_dispute(&1, &freelancer_addr);

    let ms2 = client.get_milestones();
    assert_eq!(ms2.get(1).unwrap().status, MilestoneStatus::Disputed);

    // Arbitrator resolves in freelancer's favor
    client.resolve_dispute(&1, &true);

    // Verify freelancer got another 400
    assert_eq!(token.balance(&freelancer_addr), 700);
    assert_eq!(token.balance(&contract_id), 300);

    let ms3 = client.get_milestones();
    assert_eq!(ms3.get(1).unwrap().status, MilestoneStatus::Released);
    assert_eq!(ms3.get(2).unwrap().status, MilestoneStatus::Pending);
}
