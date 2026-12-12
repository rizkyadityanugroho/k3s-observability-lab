#!/bin/bash

KUBECONFIG=./k3s.yaml kubectl delete -f k8s -R

terraform destroy --auto-approve

rm k3s.yaml
