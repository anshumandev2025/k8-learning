# Deploy the K8 Learning App to Amazon EKS

This guide deploys the frontend and backend application to AWS EKS using this pipeline:

```text
Developer pushes code to GitHub
              |
              v
      Jenkins pipeline
              |
              v
Build and push frontend/backend images to Amazon ECR
              |
              v
Jenkins updates the image tags in Git
              |
              v
ArgoCD detects the Git change
              |
              v
ArgoCD syncs Kustomize manifests to EKS
              |
              v
Kubernetes starts/updates the pods
```

This guide intentionally does not use JFrog or Kargo. The deployment flow is:

```text
Jenkins = build and publish
Git = desired deployment state
ArgoCD = deploy from Git
EKS = run the application
```

## 1. What you will deploy

The repository contains:

```text
app/backend/                  Express API
app/frontend/                 React/Vite application
k8s/base/                     Base Kubernetes manifests
k8s/overlays/dev/             Development Kustomize overlay
k8s/argocd/application.yaml  ArgoCD Application
```

The application has:

- A backend Deployment and ClusterIP Service on port `5000`
- A frontend Deployment and ClusterIP Service on port `80`
- Nginx proxying `/api/*` to the backend
- ArgoCD managing the development overlay

## 2. Requirements

Install these tools on macOS:

```bash
brew install awscli eksctl kubectl helm kustomize
```

Verify each tool:

```bash
aws --version
eksctl version
kubectl version --client
helm version
kustomize version
```

Configure an AWS account:

```bash
aws configure
aws sts get-caller-identity
```

The AWS account must allow:

- EKS cluster creation
- EC2 instance creation
- IAM role creation
- CloudFormation creation
- ECR repository creation
- EBS volume creation

Set variables that will be used throughout the guide:

```bash
export AWS_REGION=us-east-1
export AWS_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
export CLUSTER_NAME=k8-learning
export ECR_FRONTEND_REPO=k8-learning-frontend
export ECR_BACKEND_REPO=k8-learning-backend
export GITHUB_USERNAME=anshumandev2025
export GITHUB_REPOSITORY=k8-learning
export GITHUB_REPO_URL=https://github.com/${GITHUB_USERNAME}/${GITHUB_REPOSITORY}.git
```

Check the variables:

```bash
echo "$AWS_REGION"
echo "$AWS_ACCOUNT_ID"
echo "$GITHUB_REPO_URL"
```

## 3. Create the EKS cluster

For learning, use one small worker node:

```bash
eksctl create cluster \
  --name "$CLUSTER_NAME" \
  --region "$AWS_REGION" \
  --nodegroup-name learning-workers \
  --node-type t3.small \
  --nodes 1 \
  --nodes-min 1 \
  --nodes-max 2 \
  --managed
```

`eksctl` creates:

- The EKS control plane
- A VPC
- Public and private networking
- Managed worker nodes
- The `kubectl` context

Verify the context and nodes:

```bash
kubectl config current-context
kubectl get nodes
kubectl get namespaces
```

The node should eventually show:

```text
STATUS: Ready
```

Test access:

```bash
kubectl get pods --all-namespaces
```

If a command reports an authentication error, update the kubeconfig:

```bash
aws eks update-kubeconfig \
  --region "$AWS_REGION" \
  --name "$CLUSTER_NAME"
```

## 4. Understand the cluster structure

The cluster is organized by namespaces:

```text
k8-learning  Application frontend and backend
argocd       ArgoCD controller and UI
ci           Jenkins
```

Create the namespaces:

```bash
kubectl create namespace k8-learning
kubectl create namespace argocd
kubectl create namespace ci
```

Confirm:

```bash
kubectl get namespaces
```

## 5. Create ECR repositories

Create separate repositories for each image:

```bash
aws ecr create-repository \
  --repository-name "$ECR_FRONTEND_REPO" \
  --region "$AWS_REGION"

aws ecr create-repository \
  --repository-name "$ECR_BACKEND_REPO" \
  --region "$AWS_REGION"
```

It is safe to ignore an "already exists" error.

List repositories:

```bash
aws ecr describe-repositories --region "$AWS_REGION"
```

Build the repository URLs:

```bash
export ECR_FRONTEND_IMAGE="${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com/${ECR_FRONTEND_REPO}"
export ECR_BACKEND_IMAGE="${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com/${ECR_BACKEND_REPO}"

echo "$ECR_FRONTEND_IMAGE"
echo "$ECR_BACKEND_IMAGE"
```

The worker node needs ECR pull permission. The default managed node IAM role created by `eksctl` normally includes the required Amazon ECR permissions.

Verify the AWS caller:

```bash
aws sts get-caller-identity
```

## 6. Prepare the application manifest for ECR

The base Deployment currently uses placeholder tags. Replace or update the image values with:

```yaml
containers:
  - name: backend
    image: k8-learning-backend:1.0.0
    imagePullPolicy: Always
```

and:

```yaml
containers:
  - name: frontend
    image: k8-learning-frontend:1.0.0
    imagePullPolicy: Always
```

Add an `images` section to `k8s/overlays/dev/kustomization.yaml`:

```yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization

resources:
  - ../../base

images:
  - name: k8-learning-backend
    newName: <AWS_ACCOUNT_ID>.dkr.ecr.<AWS_REGION>.amazonaws.com/k8-learning-backend
    newTag: "1.0.0"
  - name: k8-learning-frontend
    newName: <AWS_ACCOUNT_ID>.dkr.ecr.<AWS_REGION>.amazonaws.com/k8-learning-frontend
    newTag: "1.0.0"
```

Replace:

```text
<AWS_ACCOUNT_ID> = the AWS account number
<AWS_REGION>     = for example us-east-1
```

Preview the final manifests:

```bash
kubectl kustomize k8s/overlays/dev
```

The preview should show ECR image names instead of the placeholder names.

Commit this initial configuration:

```bash
git add k8s/base k8s/overlays/dev
git commit -m "Configure development Kustomize images"
git push origin main
```

## 7. Install Helm

Helm is the package manager used to install Jenkins and ArgoCD.

Verify the Helm repository command:

```bash
helm version
helm repo list
```

Add repositories as needed:

```bash
helm repo add argo https://argoproj.github.io/argo-helm
helm repo add jenkins https://charts.jenkins.io
helm repo update
```

Search for charts:

```bash
helm search repo argo
helm search repo jenkins
```

## 8. Install ArgoCD

Install ArgoCD into the `argocd` namespace:

```bash
helm upgrade --install argocd argo/argo-cd \
  --namespace argocd \
  --create-namespace \
  --set server.service.type=ClusterIP \
  --wait
```

Check that ArgoCD is running:

```bash
kubectl get pods -n argocd
kubectl get services -n argocd
kubectl get deployments -n argocd
```

Wait until all pods show `Running`.

Open a temporary UI tunnel:

```bash
kubectl port-forward -n argocd service/argocd-server 8081:443
```

Keep this terminal running and open:

```text
https://localhost:8081
```

Get the initial username:

```text
admin
```

Get the initial password:

```bash
kubectl -n argocd get secret argocd-initial-admin-secret \
  -o jsonpath="{.data.password}" | base64 --decode
echo
```

After login, the initial password can be changed in ArgoCD.

## 9. Create the ArgoCD Application

Make sure [k8s/argocd/application.yaml](k8s/argocd/application.yaml) contains the Git repository and development overlay:

```yaml
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: k8-learning
  namespace: argocd
spec:
  project: default
  source:
    repoURL: https://github.com/anshumandev2025/k8-learning.git
    targetRevision: main
    path: k8s/overlays/dev
  destination:
    server: https://kubernetes.default.svc
    namespace: k8-learning
  syncPolicy:
    automated:
      prune: true
      selfHeal: true
    syncOptions:
      - CreateNamespace=true
```

Apply it:

```bash
kubectl apply -f k8s/argocd/application.yaml
```

Check status:

```bash
kubectl get applications -n argocd
kubectl get pods -n k8-learning
kubectl get services -n k8-learning
```

Watch:

```bash
kubectl get applications -n argocd --watch
```

Press `Ctrl+C` after the application shows `Synced`.

Open the application port-forward:

```bash
kubectl port-forward -n k8-learning service/frontend 8080:80
```

Open:

```text
http://localhost:8080
```

The ArgoCD UI and application use different local ports:

```text
8081 = ArgoCD
8080 = Application
```

## 10. Install Jenkins

Create an IAM service account for Jenkins ECR access:

```bash
eksctl utils associate-iam-oidc-provider \
  --region "$AWS_REGION" \
  --cluster "$CLUSTER_NAME" \
  --approve

eksctl create iamserviceaccount \
  --name jenkins \
  --namespace ci \
  --cluster "$CLUSTER_NAME" \
  --region "$AWS_REGION" \
  --attach-policy-arn arn:aws:iam::aws:policy/AmazonEC2ContainerRegistryPowerUser \
  --approve \
  --override-existing-serviceaccounts
```

Verify the IAM service account:

```bash
eksctl get iamserviceaccount \
  --cluster "$CLUSTER_NAME" \
  --region "$AWS_REGION"
```

Install Jenkins:

```bash
helm upgrade --install jenkins jenkins/jenkins \
  --namespace ci \
  --create-namespace \
  --set controller.serviceAccount.create=false \
  --set controller.serviceAccount.name=jenkins \
  --set controller.serviceType=ClusterIP \
  --set persistence.enabled=true \
  --set persistence.size=8Gi \
  --wait
```

Check the Helm values if the chart reports unknown keys:

```bash
helm show values jenkins/jenkins | grep -n "serviceAccount"
helm show values jenkins/jenkins | grep -n "persistence"
```

Check Jenkins:

```bash
kubectl get pods -n ci
kubectl get services -n ci
kubectl get pvc -n ci
kubectl get serviceaccount jenkins -n ci
```

Wait until the Jenkins pod is `Running` and `1/1 Ready`.

Open Jenkins:

```bash
kubectl port-forward -n ci service/jenkins 8082:8080
```

Open:

```text
http://localhost:8082
```

Get the initial password:

```bash
kubectl -n ci get secret jenkins \
  -o jsonpath="{.data.jenkins-admin-password}" | base64 --decode
echo
```

The username is:

```text
admin
```

Install the Jenkins plugins:

```text
Git
GitHub
Pipeline
Kubernetes
Kubernetes CLI
Credentials
```

You can install plugins from:

```text
Manage Jenkins -> Plugins -> Available plugins
```

Restart Jenkins if Jenkins requests it.

## 11. Configure Jenkins inside Kubernetes

Open:

```text
Manage Jenkins
  -> Clouds
  -> New cloud
  -> Kubernetes
```

Set:

```text
Name: kubernetes
Kubernetes URL: https://kubernetes.default.svc
Kubernetes Namespace: ci
Jenkins URL: http://jenkins.ci.svc.cluster.local:8080
```

The Jenkins URL must use Kubernetes DNS. It must not use `localhost`.

Add Jenkins credentials:

```text
Manage Jenkins
  -> Credentials
  -> System
  -> Global credentials
  -> Add Credentials
```

Create a GitHub credential:

```text
Kind: Username with password
Username: your GitHub username
Password: your GitHub Personal Access Token
ID: github-credentials
```

The token needs repository:

```text
Contents: Read and write
Metadata: Read
```

Do not commit the token to Git.

## 12. Create the Jenkins pipeline

Create `Jenkinsfile` in the repository root.

```groovy
pipeline {
    agent {
        kubernetes {
            yaml """
apiVersion: v1
kind: Pod
spec:
  serviceAccountName: jenkins
  containers:
    - name: jnlp
      image: jenkins/inbound-agent:3309.v27b_9314fd1a_4-1
      tty: true
    - name: kaniko
      image: gcr.io/kaniko-project/executor:v1.23.2-debug
      command:
        - /busybox/cat
      tty: true
    - name: kustomize
      image: alpine/k8s:1.31.0
      command:
        - /bin/sh
      args:
        - -c
        - sleep 3600
      tty: true
"""
        }
    }

    environment {
        AWS_REGION = 'us-east-1'
        AWS_ACCOUNT_ID = '123456789012'
        ECR_FRONTEND_IMAGE =
            "${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com/k8-learning-frontend"
        ECR_BACKEND_IMAGE =
            "${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com/k8-learning-backend"
        GIT_REPO = 'https://github.com/anshumandev2025/k8-learning.git'
        IMAGE_TAG = "1.0.${BUILD_NUMBER}"
    }

    stages {
        stage('Checkout') {
            steps {
                checkout scm
            }
        }

        stage('Build and Push Backend') {
            steps {
                container('kaniko') {
                    sh """
                        /kaniko/executor \
                          --context=$WORKSPACE/app/backend \
                          --dockerfile=$WORKSPACE/app/backend/Dockerfile \
                          --destination=$ECR_BACKEND_IMAGE:$IMAGE_TAG \
                          --cache=true \
                          --use-new-run
                    """
                }
            }
        }

        stage('Build and Push Frontend') {
            steps {
                container('kaniko') {
                    sh """
                        /kaniko/executor \
                          --context=$WORKSPACE/app/frontend \
                          --dockerfile=$WORKSPACE/app/frontend/Dockerfile \
                          --destination=$ECR_FRONTEND_IMAGE:$IMAGE_TAG \
                          --cache=true \
                          --use-new-run
                    """
                }
            }
        }

        stage('Update Kustomize Image Tags') {
            steps {
                container('kustomize') {
                    sh """
                        cd $WORKSPACE/k8s/overlays/dev

                        kustomize edit set image \
                          k8-learning-backend=$ECR_BACKEND_IMAGE:$IMAGE_TAG

                        kustomize edit set image \
                          k8-learning-frontend=$ECR_FRONTEND_IMAGE:$IMAGE_TAG
                    """
                }
            }
        }

        stage('Commit and Push') {
            steps {
                withCredentials([
                    usernamePassword(
                        credentialsId: 'github-credentials',
                        usernameVariable: 'GIT_USER',
                        passwordVariable: 'GIT_PAT'
                    )
                ]) {
                    sh '''
                        cd $WORKSPACE

                        git config user.name "Jenkins"
                        git config user.email "jenkins@example.com"

                        git add k8s/overlays/dev/kustomization.yaml
                        git diff --cached --quiet && exit 0

                        git commit -m "Deploy image tag 1.0.${BUILD_NUMBER}"

                        git remote set-url origin \
                          "https://${GIT_USER}:${GIT_PAT}@github.com/anshumandev2025/k8-learning.git"

                        git push origin HEAD:main

                        git remote set-url origin "$GIT_REPO"
                    '''
                }
            }
        }
    }

    post {
        success {
            echo "Published image tag 1.0.${BUILD_NUMBER}"
        }
    }
}
```

Replace:

```text
AWS_ACCOUNT_ID = your 12-digit AWS account ID
AWS_REGION     = your EKS region
GIT_REPO       = your GitHub repository URL
GitHub URL     = your GitHub repository URL
```

Commit it:

```bash
git add Jenkinsfile k8s/overlays/dev/kustomization.yaml
git commit -m "Add Jenkins build pipeline"
git push origin main
```

## 13. Create the Jenkins job

In Jenkins:

```text
New Item
  -> Multibranch Pipeline
  -> Add Branch Source
  -> Git
  -> Repository HTTPS URL
  -> Credentials: github-credentials
  -> Save
```

Set repository scanning:

```text
Configure
  -> Scan Repository Triggers
  -> Periodically if not otherwise
  -> Interval: 1 minute
```

This trigger means Jenkins polls Git when no GitHub webhook is configured.

If GitHub webhooks are desired, add:

```text
Repository Settings
  -> Webhooks
  -> Add webhook
  -> Payload URL: https://your-public-jenkins-url/github-webhook/
```

Jenkins on a localhost port-forward cannot receive a GitHub webhook from the internet.

## 14. Understand one Jenkins build

Suppose Jenkins build number is `42`.

The pipeline creates:

```text
k8-learning-backend:1.0.42
k8-learning-frontend:1.0.42
```

Images are pushed to:

```text
<account>.dkr.ecr.us-east-1.amazonaws.com/k8-learning-backend:1.0.42
<account>.dkr.ecr.us-east-1.amazonaws.com/k8-learning-frontend:1.0.42
```

Then Jenkins updates:

```text
k8s/overlays/dev/kustomization.yaml
```

The commit is pushed to Git. ArgoCD sees a Git change and syncs the application.

ArgoCD does not need a Jenkins webhook. Jenkins only updates Git and ArgoCD continuously compares Git with EKS.

## 15. Run the complete pipeline

Start Jenkins by opening it:

```bash
kubectl port-forward -n ci service/jenkins 8082:8080
```

Then open Jenkins and run the `main` branch job manually.

Watch Jenkins pods:

```bash
kubectl get pods -n ci --watch
```

Press `Ctrl+C` after the build agents finish.

Watch application pods:

```bash
kubectl get pods -n k8-learning --watch
```

After the build, verify ECR images:

```bash
aws ecr describe-images \
  --repository-name "$ECR_BACKEND_REPO" \
  --region "$AWS_REGION"

aws ecr describe-images \
  --repository-name "$ECR_FRONTEND_REPO" \
  --region "$AWS_REGION"
```

Verify the image tags in ArgoCD:

```bash
kubectl get deployment backend -n k8-learning \
  -o jsonpath='{.spec.template.spec.containers[0].image}'

echo

kubectl get deployment frontend -n k8-learning \
  -o jsonpath='{.spec.template.spec.containers[0].image}'

echo
```

Check Git:

```bash
git pull origin main
git --no-pager log -3 --oneline
cat k8s/overlays/dev/kustomization.yaml
```

## 16. Check ArgoCD and Kubernetes

Port-forward ArgoCD:

```bash
kubectl port-forward -n argocd service/argocd-server 8081:443
```

Open `https://localhost:8081`.

The `k8-learning` Application should show:

```text
Synced
Healthy
```

Check resources using `kubectl`:

```bash
kubectl get all -n k8-learning
kubectl get configmap -n k8-learning
kubectl get events -n k8-learning --sort-by=.lastTimestamp
```

Check application logs:

```bash
kubectl logs -n k8-learning deployment/backend
kubectl logs -n k8-learning deployment/frontend
```

Check pod status:

```bash
kubectl describe pods -n k8-learning
```

## 17. Open the application

Port-forward the frontend:

```bash
kubectl port-forward -n k8-learning service/frontend 8080:80
```

Open:

```text
http://localhost:8080
```

Click **Get Message**.

The browser should display:

```text
Hello from the Express backend!
```

## 18. Test a source-code change

Make a frontend change:

```jsx
setMessage(response.data.message)
```

Commit and push:

```bash
git add app/frontend/src/App.jsx
git commit -m "Update frontend"
git push origin main
```

Jenkins detects the push and:

1. Builds the frontend and backend.
2. Pushes `1.0.<build-number>` images to ECR.
3. Updates Kustomize image tags.
4. Commits and pushes those tags.
5. ArgoCD detects the Git commit.
6. Kubernetes rolls out the new Deployments.

Watch rollout:

```bash
kubectl rollout status deployment/frontend -n k8-learning
kubectl rollout status deployment/backend -n k8-learning
```

## 19. Roll back

Find previous image tags:

```bash
aws ecr describe-images \
  --repository-name "$ECR_FRONTEND_REPO" \
  --region "$AWS_REGION" \
  --query 'imageDetails[].imageTags'
```

A Git rollback is the safest option:

```bash
git --no-pager log --oneline
git revert <commit-that-updated-the-image-tag>
git push origin main
```

ArgoCD will restore the previous Git desired state.

You can also manually update and push the development overlay:

```bash
cd k8s/overlays/dev

kustomize edit set image \
  k8-learning-backend=<previous-backend-image>

kustomize edit set image \
  k8-learning-frontend=<previous-frontend-image>
```

Then:

```bash
git add kustomization.yaml
git commit -m "Rollback frontend and backend images"
git push origin main
```

## 20. How to enter a running pod

List pods:

```bash
kubectl get pods -n k8-learning
```

Open a shell in a pod:

```bash
kubectl exec -n k8-learning \
  -it deployment/backend \
  -- sh
```

For the frontend Nginx container:

```bash
kubectl exec -n k8-learning \
  -it deployment/frontend \
  -- sh
```

Exit the shell:

```bash
exit
```

To view a specific container:

```bash
kubectl get pod <pod-name> -n k8-learning -o yaml
```

## 21. Daily operations

Port-forward Jenkins:

```bash
kubectl port-forward -n ci service/jenkins 8082:8080
```

Port-forward ArgoCD:

```bash
kubectl port-forward -n argocd service/argocd-server 8081:443
```

Port-forward application:

```bash
kubectl port-forward -n k8-learning service/frontend 8080:80
```

Useful status commands:

```bash
kubectl get nodes
kubectl get pods -A
kubectl get applications -n argocd
kubectl get pods -n k8-learning
kubectl get pods -n ci
```

## 22. Scale the cluster to save cost

EKS cannot be paused like an EC2 instance. The EKS control plane continues to cost money while the cluster exists.

List node groups:

```bash
eksctl get nodegroup \
  --cluster "$CLUSTER_NAME" \
  --region "$AWS_REGION"
```

Scale nodes to zero:

```bash
aws eks update-nodegroup-config \
  --cluster-name "$CLUSTER_NAME" \
  --nodegroup-name learning-workers \
  --region "$AWS_REGION" \
  --scaling-config "minSize=0,maxSize=2,desiredSize=0"
```

Start it again:

```bash
aws eks update-nodegroup-config \
  --cluster-name "$CLUSTER_NAME" \
  --nodegroup-name learning-workers \
  --region "$AWS_REGION" \
  --scaling-config "minSize=1,maxSize=2,desiredSize=1"
```

Wait for the node:

```bash
kubectl get nodes --watch
```

Scaling to zero may stop Jenkins and application pods. The EKS control plane still remains active.

## 23. Optional scheduled node scaling

AWS can scale the node group using EventBridge and Lambda.

Stop node scaling command:

```bash
aws eks update-nodegroup-config \
  --cluster-name k8-learning \
  --nodegroup-name learning-workers \
  --region us-east-1 \
  --scaling-config "minSize=0,maxSize=2,desiredSize=0"
```

Start node scaling command:

```bash
aws eks update-nodegroup-config \
  --cluster-name k8-learning \
  --nodegroup-name learning-workers \
  --region us-east-1 \
  --scaling-config "minSize=1,maxSize=2,desiredSize=1"
```

Create EventBridge schedules that invoke a Lambda function containing the `Stop` or `Start` command.

Use an IAM role with only:

```text
eks:UpdateNodegroupConfig
```

restricted to this node group.

Do not run AWS scaling commands inside a Kubernetes CronJob unless it has a dedicated IAM role and AWS credentials. EventBridge and Lambda are simpler for AWS resource scheduling.

## 24. Delete the application only

Remove application resources while keeping ArgoCD and Jenkins:

```bash
kubectl delete -k k8s/overlays/dev
kubectl delete namespace k8-learning
```

Or use the ArgoCD Application:

```bash
kubectl delete -f k8s/argocd/application.yaml
```

## 25. Delete Jenkins and ArgoCD

Uninstall Jenkins:

```bash
helm uninstall jenkins --namespace ci
kubectl delete namespace ci
```

If Jenkins used an IAM service account, remove it:

```bash
eksctl delete iamserviceaccount \
  --name jenkins \
  --namespace ci \
  --cluster "$CLUSTER_NAME" \
  --region "$AWS_REGION"
```

Uninstall ArgoCD:

```bash
helm uninstall argocd --namespace argocd
kubectl delete namespace argocd
```

Delete the ArgoCD application first if it is still active:

```bash
kubectl delete -f k8s/argocd/application.yaml --ignore-not-found
```

## 26. Delete ECR repositories

Deleting repositories is destructive and removes the stored images:

```bash
aws ecr delete-repository \
  --repository-name "$ECR_FRONTEND_REPO" \
  --region "$AWS_REGION" \
  --force

aws ecr delete-repository \
  --repository-name "$ECR_BACKEND_REPO" \
  --region "$AWS_REGION" \
  --force
```

## 27. Delete AWS load balancers and volumes

List load balancers:

```bash
aws elbv2 describe-load-balancers \
  --region "$AWS_REGION" \
  --query 'LoadBalancers[].{Name:LoadBalancerName,Arn:LoadBalancerArn}'
```

List EBS volumes:

```bash
aws ec2 describe-volumes \
  --region "$AWS_REGION" \
  --query 'Volumes[].{Id:VolumeId,State:State,Size:Size}'
```

Delete leftover Kubernetes-created resources before deleting the cluster.

If an AWS Load Balancer was created manually, delete it:

```bash
aws elbv2 delete-load-balancer \
  --load-balancer-arn <LOAD_BALANCER_ARN>
```

If an EBS volume is deliberately no longer needed:

```bash
aws ec2 delete-volume --volume-id <VOLUME_ID>
```

Only delete resources that belong to this learning setup.

## 28. Delete the complete EKS cluster

Check clusters first:

```bash
eksctl get cluster --region "$AWS_REGION"
```

Delete the complete cluster:

```bash
eksctl delete cluster \
  --name "$CLUSTER_NAME" \
  --region "$AWS_REGION" \
  --wait
```

This removes:

- The EKS control plane
- Managed worker nodes
- Eksctl-created VPC resources
- CloudFormation stacks created for the cluster

Verify:

```bash
eksctl get cluster --region "$AWS_REGION"
aws eks list-clusters --region "$AWS_REGION"
```

Also verify in AWS:

```bash
aws elbv2 describe-load-balancers --region "$AWS_REGION"
aws ec2 describe-nat-gateways --region "$AWS_REGION"
aws ec2 describe-volumes --region "$AWS_REGION"
aws ec2 describe-addresses --region "$AWS_REGION"
```

Delete manual resources if they still exist and belong to this setup.

## 29. Expected learning cost

The biggest recurring costs are:

- EKS control plane
- EC2 worker nodes
- EBS volumes
- Load balancers
- NAT gateways
- Public data transfer
- CloudWatch logs

For learning, the safest cost pattern is:

```text
One t3.small node
No NAT gateway dependency
No public AWS Load Balancer
Use kubectl port-forward
Delete the cluster after the lab
```

The EKS control plane charge continues even when worker nodes are scaled to zero.

## 30. Troubleshooting

### Check cluster access

```bash
kubectl config current-context
aws sts get-caller-identity
kubectl get nodes
```

### Check ArgoCD

```bash
kubectl get applications -n argocd
kubectl describe application k8-learning -n argocd
kubectl get pods -n argocd
```

### Check Jenkins

```bash
kubectl get pods -n ci
kubectl get events -n ci
kubectl logs -n ci deployment/jenkins
```

### Check application

```bash
kubectl get pods -n k8-learning
kubectl get all -n k8-learning
kubectl describe pods -n k8-learning
kubectl logs -n k8-learning deployment/backend
kubectl logs -n k8-learning deployment/frontend
```

### Check ECR authentication

```bash
aws ecr get-login-password \
  --region "$AWS_REGION" |
  docker login \
  --username AWS \
  --password-stdin \
  "${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com"
```

This Docker login is optional for Jenkins running on EKS. Jenkins should use its IAM role for Kaniko.

### Force ArgoCD sync

Use the UI or patch the Application:

```bash
kubectl patch application k8-learning \
  -n argocd \
  --type merge \
  -p '{"operation":{"initiatedBy":{"username":"kubectl"},"sync":{}}}'
```

### Restart application Deployments

```bash
kubectl rollout restart deployment/backend -n k8-learning
kubectl rollout restart deployment/frontend -n k8-learning
kubectl rollout status deployment/backend -n k8-learning
kubectl rollout status deployment/frontend -n k8-learning
```
