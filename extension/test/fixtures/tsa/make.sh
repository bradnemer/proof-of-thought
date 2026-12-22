#!/bin/sh
# Builds a throwaway test timestamp authority: root -> intermediate -> TSA.
# These keys exist only for tests. Run from this folder.
set -e
cat > tsa.cnf <<'CNF'
[ req ]
distinguished_name = dn
prompt = no
[ dn ]
CN = placeholder
[ ca_ext ]
basicConstraints = critical,CA:true
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash
[ tsa_ext ]
basicConstraints = CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,timeStamping
subjectKeyIdentifier = hash
authorityInfoAccess = caIssuers;URI:http://localhost/test-intermediate.der
[ tsa ]
default_tsa = tsa_config
[ tsa_config ]
dir = .
serial = ./serial
signer_cert = ./tsa.pem
certs = ./tsa.pem
signer_key = ./tsa.key
signer_digest = sha256
default_policy = 1.2.3.4.1
digests = sha256
accuracy = secs:1
ess_cert_id_alg = sha256
ordering = no
tsa_name = no
ess_cert_id_chain = no
CNF
openssl req -x509 -newkey rsa:2048 -nodes -keyout root.key -out root.pem -days 3650 -subj "/CN=Test Root" -config tsa.cnf -extensions ca_ext
openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout int.key -out int.csr -subj "/CN=Test Intermediate" -config tsa.cnf
openssl x509 -req -in int.csr -CA root.pem -CAkey root.key -CAcreateserial -out int.pem -days 3650 -extfile tsa.cnf -extensions ca_ext
openssl req -newkey rsa:2048 -nodes -keyout tsa.key -out tsa.csr -subj "/CN=Test Timestamp Service" -config tsa.cnf
openssl x509 -req -in tsa.csr -CA int.pem -CAkey int.key -CAcreateserial -out tsa.pem -days 3650 -extfile tsa.cnf -extensions tsa_ext
echo 01 > serial
openssl x509 -in int.pem -outform der -out int.der
rm -f *.csr *.srl
