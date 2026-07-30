#![no_std]
use soroban_sdk::{contract, contractimpl, contracttype, token, Address, Env, String, Vec};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum MilestoneStatus {
    Pending,
    Disputed,
    Released,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Milestone {
    pub description: String,
    pub amount: i128,
    pub status: MilestoneStatus,
}

#[contracttype]
pub enum DataKey {
    Client,
    Freelancer,
    Arbitrator,
    Token,
    Milestones,
}

#[contract]
pub struct MilestoneEscrow;

#[contractimpl]
impl MilestoneEscrow {
    pub fn initialize(
        env: Env,
        client: Address,
        freelancer: Address,
        arbitrator: Address,
        token: Address,
        milestones: Vec<Milestone>,
    ) {
        client.require_auth();
        
        if env.storage().instance().has(&DataKey::Client) {
            panic!("already initialized");
        }

        // Calculate total amount
        let mut total_amount: i128 = 0;
        for m in milestones.iter() {
            total_amount += m.amount;
        }

        // Transfer funds from client to contract
        let token_client = token::Client::new(&env, &token);
        token_client.transfer(&client, &env.current_contract_address(), &total_amount);

        env.storage().instance().set(&DataKey::Client, &client);
        env.storage().instance().set(&DataKey::Freelancer, &freelancer);
        env.storage().instance().set(&DataKey::Arbitrator, &arbitrator);
        env.storage().instance().set(&DataKey::Token, &token);
        env.storage().instance().set(&DataKey::Milestones, &milestones);
    }

    pub fn approve_milestone(env: Env, index: u32) {
        let client: Address = env.storage().instance().get(&DataKey::Client).unwrap();
        client.require_auth();

        let mut milestones: Vec<Milestone> = env.storage().instance().get(&DataKey::Milestones).unwrap();
        let mut milestone = milestones.get(index).unwrap();

        if milestone.status != MilestoneStatus::Pending {
            panic!("milestone is not pending");
        }

        milestone.status = MilestoneStatus::Released;
        milestones.set(index, milestone.clone());
        env.storage().instance().set(&DataKey::Milestones, &milestones);

        let token: Address = env.storage().instance().get(&DataKey::Token).unwrap();
        let freelancer: Address = env.storage().instance().get(&DataKey::Freelancer).unwrap();
        
        let token_client = token::Client::new(&env, &token);
        token_client.transfer(&env.current_contract_address(), &freelancer, &milestone.amount);
    }

    pub fn raise_dispute(env: Env, index: u32, caller: Address) {
        caller.require_auth();
        
        let client: Address = env.storage().instance().get(&DataKey::Client).unwrap();
        let freelancer: Address = env.storage().instance().get(&DataKey::Freelancer).unwrap();

        if caller != client && caller != freelancer {
            panic!("only client or freelancer can raise dispute");
        }

        let mut milestones: Vec<Milestone> = env.storage().instance().get(&DataKey::Milestones).unwrap();
        let mut milestone = milestones.get(index).unwrap();

        if milestone.status != MilestoneStatus::Pending {
            panic!("milestone is not pending");
        }

        milestone.status = MilestoneStatus::Disputed;
        milestones.set(index, milestone);
        env.storage().instance().set(&DataKey::Milestones, &milestones);
    }

    pub fn resolve_dispute(env: Env, index: u32, release_to_freelancer: bool) {
        let arbitrator: Address = env.storage().instance().get(&DataKey::Arbitrator).unwrap();
        arbitrator.require_auth();

        let mut milestones: Vec<Milestone> = env.storage().instance().get(&DataKey::Milestones).unwrap();
        let mut milestone = milestones.get(index).unwrap();

        if milestone.status != MilestoneStatus::Disputed {
            panic!("milestone is not disputed");
        }

        if release_to_freelancer {
            milestone.status = MilestoneStatus::Released;
            milestones.set(index, milestone.clone());
            env.storage().instance().set(&DataKey::Milestones, &milestones);

            let token: Address = env.storage().instance().get(&DataKey::Token).unwrap();
            let freelancer: Address = env.storage().instance().get(&DataKey::Freelancer).unwrap();
            
            let token_client = token::Client::new(&env, &token);
            token_client.transfer(&env.current_contract_address(), &freelancer, &milestone.amount);
        } else {
            // Revert back to pending, client still has control (funds stay in escrow)
            milestone.status = MilestoneStatus::Pending;
            milestones.set(index, milestone);
            env.storage().instance().set(&DataKey::Milestones, &milestones);
        }
    }

    pub fn get_milestones(env: Env) -> Vec<Milestone> {
        env.storage().instance().get(&DataKey::Milestones).unwrap_or(Vec::new(&env))
    }
}

mod test;
