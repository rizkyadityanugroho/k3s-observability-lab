# SRE Capstone: k3s Observability Lab on AWS

A k3s observability lab with four node roles (control, obs, workers, db) and
a full LGTM-style (metrics / logs / traces) stack — provisioned with Terraform,
instrumented with OpenTelemetry, and monitored through Prometheus + Grafana +
Loki + Tempo.

The infrastructure and workload manifests are designed to be deployed through
`deploy.sh` and easily teardown with `teardown.sh`

## What this demonstrates

- Terraform root-module composition and reusable VPC / security-group modules.
- Security-group rules using reusable named ingress presets plus custom rules.
- EC2 bootstrap using cloud-init `user_data` and a shared k3s token.
- Worker placement with `count.index % length(public_subnet_ids)`.
- A Node.js API (`app/`) instrumented with the OpenTelemetry Node SDK, sending
  metrics, traces, and logs to Grafana Alloy.
- Prometheus `remote_write` receiver (Prometheus scrapes Alloy's metrics
  endpoint) plus an explicit PgBouncer scrape job.
- PgBouncer as a connection pooler between the API and PostgreSQL, with the
  official Prometheus community exporter.
- Pre-provisioned Grafana datasources and a dashboard-as-code resource
  (`grafana-datasources.yaml`, `grafana-v2-dashboard.yaml`, `grafana-provider.yaml`).

## Architecture

```mermaid
flowchart LR
    client["Your laptop<br/>kubectl · browser · k6"]

    subgraph aws["AWS"]
        igw["Internet gateway"]
        subgraph vpc["VPC · two public subnets, one per AZ"]
            control["control-node · AZ 1<br/>t4g.small · k3s server<br/>bastion"]
            subgraph agents["k3s agents"]
                obs["obs-node · AZ 1<br/>t4g.small<br/>Alloy · Prometheus · Loki · Tempo · Grafana"]
                worker0["workers-node-1 · AZ 1<br/>t4g.micro<br/>node-api"]
                worker1["workers-node-2 · AZ 2<br/>t4g.micro<br/>node-api"]
                db["db-node · AZ 1<br/>t4g.small<br/>PostgreSQL · PgBouncer · PgBouncer exporter"]
            end
            mesh["UDP 8472 · Flannel VXLAN<br/>open between every pair of nodes,<br/>so pod traffic needs no other rule"]
        end
    end

    client --> igw
    igw -->|"22 SSH · 6443 API"| control
    igw -->|"30000 Grafana"| obs
    igw -->|"80 HTTP · Traefik"| worker0
    igw -->|"80 HTTP · Traefik"| worker1

    control -->|"22 SSH · 10250 kubelet"| agents
    agents -->|"6443 join"| control

    worker0 -.->|"OTLP"| obs
    worker1 -.->|"OTLP"| obs
    worker0 -.->|"6432 PgBouncer"| db
    worker1 -.->|"6432 PgBouncer"| db
    obs -.->|"scrape 9127"| db

    style control fill:#e5dbff,stroke:#6741d9
    style obs fill:#d0ebff,stroke:#1971c2
    style worker0 fill:#d3f9d8,stroke:#2b8a3e
    style worker1 fill:#d3f9d8,stroke:#2b8a3e
    style db fill:#ffe8cc,stroke:#e67700
    style mesh fill:#f8f9fa,stroke:#868e96,stroke-dasharray: 4 4
```

Solid arrows are security group rules. Dotted arrows are pod traffic, which
travels inside the Flannel VXLAN tunnel on UDP 8472.

**Node roles** (from `ec2.tf` / `security_groups.tf`):

| Node | Instance | k3s role | label | Workloads |
|---|---:|---|---|---|
| `control-node` | `t4g.small` | server | `role=control` | k3s control plane, bastion |
| `obs-node` | `t4g.small` | agent | `role=obs` | Alloy, Prometheus, Loki, Tempo, Grafana |
| `workers-node` ×2 | `t4g.micro` | agent | `role=worker` | `node-api` |
| `db-node` | `t4g.small` | agent | `role=db` | Postgres, PgBouncer, PgBouncer exporter |

Ingress rules are declared per-SG in `security_groups.tf`; all nodes open
UDP 8472 to each other for VXLAN.

## Folder Layout

```bash
k3s-observability-lab
├── app/                       # the NodeJS app
├── k8s/                       # K8s manifest...
│   ├── api/                   # ...for the application + database
│   └── o11y/                  # ...for the observability stack 
├── modules                    # the terraform manifests...
│   ├── ec2                    # ...for the EC2 instances
│   ├── sg/                    # ...for the security groups for each EC2 instances 
│   └── vpc/                   # ...for the VPC
├── ec2.tf                     # Defining the EC2 instances to be spawned
├── main.tf                    # Defining the terraform backend, providers, VPC, and ECR
├── security_groups.tf         # Defining the security groups to be used by the EC2
├── terraform.tfvars           # Variables that will be used by .tf files in the root folder
```

## Requirements

- Terraform
- AWS CLI credentials with EC2/VPC permissions
- An existing SSH public key
- `kubectl` for cluster validation
- AWS region with an Ubuntu ARM64 AMI and an ARM-compatible instance type,
  such as `t4g.micro`
- Grafana k6

## Configuration

Create an untracked `terraform.tfvars` from your local values. Use the example
file as reference:

```hcl
vpc_cidr      = "192.168.10.0/24"
vpc_az_count  = 2
vpc_host_bits = 1
vpc_name      = "sre-vpc"
key_pair_path = "~/.ssh/id_ed25519.pub"
```

`key_pair_path` is your SSH public key; it appears (rather than the private key)
in the EC2 module.

Fill in your AWS profile, region, and app image references in `deploy.sh`

```bash
export AWS_PROFILE=[AWS profile here]
...

REGION=[AWS Region]
...

APP=[APP image:tag]
```

And finally, fill in your AWS Account ID, AWS region, and app name:tag in ./k8s/api/node-api.yaml

```hcl
image: <ACCOUNT_ID>.dkr.ecr.<REGION>.amazonaws.com/node-api:<TAG> #Fill this values accordingly
```

## Deploy

After you're done with the configuration, initialize terraform first:

```bash
terraform init
terraform fmt -recursive
terraform validate
terraform plan
```

To bring up the cluster, build/push the app image, and apply the manifests:

```bash
./deploy.sh
```

Get the control-node address:

```bash
terraform output -raw bastion_ip
terraform output -raw bastion_dns
```

SSH directly to the control node:

```bash
export CONTROL_IP=$(terraform output -raw bastion_ip)
ssh -i <PRIVATE_KEY_PATH> ubuntu@$CONTROL_IP
```

## Validate

Confirm that all nodes joined:

```bash
KUBECONFIG=./k3s.yaml kubectl get nodes -o wide
KUBECONFIG=./k3s.yaml kubectl get pods -A -o wide
```

### The stack, port by port

| Component | Service DNS | Reachable |
|---|---|---|
| Node API | `node-api` : 80 | via Ingress `node-api.local` |
| PgBouncer | `pgbouncer` : 6432 | db node |
| PostgreSQL | `pg` : 5432 | db node, direct |
| PgBouncer exporter | `pgbouncer-exporter` : 9127 `/metrics` | db node |
| Prometheus | `prom` : 9090 | obs node |
| Loki | `loki` : 3100 | obs node |
| Tempo | `tempo` : 3200 | obs node |
| Grafana | `grafana` : 30000 NodePort | obs node |

### Test the PgBouncer exporter

Port-forward and hit the metrics endpoint:

```bash
kubectl port-forward service/pgbouncer-exporter 9127:9127 &
curl -s localhost:9127/metrics | grep '^pgbouncer_'
```

Expected families include `pgbouncer_client_connections` (labels `database`,
`user`, `application_name`, `state`), `pgbouncer_pools_client_waiting_connections`,
and `pgbouncer_stats_queries_pooled_total`.

### Validate the full path

The API is exposed via Traefik on the worker nodes. Send a request to either
worker's public IP with the matching `Host` header:

```bash
curl -i -H 'Host: node-api.local' http://"$EC2_IP"
```

Do not use `curl localhost` to test ServiceLB. k3s ServiceLB installs DNAT
rules. Loopback traffic does not take the same PREROUTING path as traffic
addressed to the node IP, and `ss -tlnp` will not show a userspace listener on
port 80.

## Load testing
Provided in this repo is a simple load testing script with Grafana k6.
Invoke it with:

```bash
./run-load.sh
```

This script defaults to ap-southeast-3 region, and automatically detects public IP address
of worker nodes, which then will be used to run the actual load test script in `load.js`

## Observability

### Metrics

Prometheus (`prom`) is the single source of truth for metrics:

- It scrapes Alloy's own metrics endpoint (`alloy:8888`) and the PgBouncer
  exporter (`pgbouncer-exporter:9127`).
- The API's OTel metrics reach Prometheus over Alloy's `remote_write` receiver.

From Grafana, the Prometheus datasource (`prom:9090`) is the default.

### Logs

The API ships pino logs over OTLP to Alloy, which forwards them to Loki
(`loki:3100`). Query with:

```logql
{job="node-api"}
```

### Traces

The API ships OTLP traces to Alloy, which forwards to Tempo (`tempo:4317`),
with Grafana's Tempo datasource configured for trace→log correlation.

### PgBouncer metrics caveat

`pgbouncer_client_connections` is a **current-value gauge**. To aggregate by
client state, do NOT apply a rate — sum it:

```promql
sum by (state)(
  pgbouncer_client_connections{database="appdb"}
)
```

For pooled-query throughput (a true counter), a rate is correct:

```promql
sum by (database)(
  rate(pgbouncer_stats_queries_pooled_total{database="appdb"}[5m])
)
```

## Security-group design

`security_groups.tf` assigns security groups by node role. The public entry
points are deliberately narrow:

| Node group | Ingress beyond VXLAN | Purpose |
|---|---|---|
| control | admin IP → 22, 6443 | SSH and Kubernetes API |
| obs | control SG → 22, 10250; admin IP → 30000 | node management and Grafana |
| workers | control SG → 22, 10250; admin IP → 80 | node management and Traefik |
| db | control SG → 22, 10250 | node management only |

Every node group permits UDP/8472 from each other node group for Flannel VXLAN.
PgBouncer, PostgreSQL, OTLP, and exporter endpoints are ClusterIP/pod traffic
over the overlay, not public node listeners; they do not have dedicated
internet-facing security-group rules.

## Bootstrap behavior

`user_data` runs on first boot. Editing the script after an EC2 instance
already exists does not rerun it. Replace the instance when testing an amended
bootstrap script:

```bash
terraform apply -replace='aws_instance.ec2_control'
terraform apply -replace='aws_instance.ec2_workers[0]'
```

A shared `k3s_token` allows agents to join the control plane (see
`modules/ec2/main.tf`). It is suitable for this short-lived lab, but it appears
in Terraform state and instance user data. Production infrastructure should
source it from SSM Parameter Store or Secrets Manager.

## Teardown

This project creates billable EC2 and EBS resources. Destroy it after each lab
session:

```bash
./teardown.sh
```

Then verify the AWS console has no remaining instances, volumes, elastic IPs,
or security groups created by this project.

## Limits

This is a learning environment, not a production Kubernetes design.

- One control-plane node. No control-plane HA.
- Public subnet placement to avoid NAT Gateway cost.
- One shared, plaintext lab token in Terraform state and `user_data` (see
  `modules/ec2/main.tf` and `ec2.tf`).
- The app image is a private ECR image; `deploy.sh` builds multi-arch
  (`linux/amd64,linux/arm64`) and pushes it, with an `ecr-cred` image pull
  secret and `imagePullSecrets` on the API Deployment.
- Lab credentials (`postgres`, `pgbouncer`) are plaintext in `k8s/` secrets —
  fine for a throwaway lab, never for anything shared.
- No remote state locking, autoscaling, backups, or automated node
  replacement.
- k3s bundled components rather than a managed Kubernetes service.

A production follow-up would use private worker subnets, a load
balancer, encrypted secret delivery, remote state with locking, monitoring, and
either an HA k3s topology or EKS.

## Notes

Inspired by the project structure discussion in
[`corymhall/example-terraform-project`](https://github.com/corymhall/example-terraform-project).
The implementation here is intentionally smaller and focused on one k3s lab
cluster.
