variable "ec2_type" {
  type        = string
  description = "EC2 Instance Type"
  default     = "t4g.micro"
}

variable "ssh_key_name" {
  type        = string
  description = "SSH Key Name"
  default     = null
}

variable "subnet_ids" {
  type        = list(string)
  description = "List of subnet ID"
}

variable "sg_id" {
  type        = list(string)
  description = "List of security group IDs used by EC2"
}

variable "ec2_name" {
  type        = string
  description = "EC2 name"
}

variable "ec2_count" {
  type        = number
  description = "Number of EC2"
  default     = 1
}

variable "user_data" {
  type        = string
  description = "User data to be executed"
  default     = null
}

variable "ami_id" {
  type        = string
  description = "Pinned Ubuntu 26.04 arm64 AMI. Change only after regression testing."
  # ubuntu-resolute-26.04-arm64-server-20261022, kernel 7.0.0-1014 (last verified good)
  default = "ami-0d8f1727596c0256b"
}
