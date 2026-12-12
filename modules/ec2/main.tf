resource "aws_instance" "ec2" {
  count                  = var.ec2_count
  ami                    = var.ami_id
  instance_type          = var.ec2_type
  subnet_id              = var.subnet_ids[count.index % length(var.subnet_ids)]
  vpc_security_group_ids = var.sg_id
  key_name               = var.ssh_key_name
  tags                   = { Name = "${var.ec2_name}-${count.index + 1}" }
  user_data              = var.user_data
}


